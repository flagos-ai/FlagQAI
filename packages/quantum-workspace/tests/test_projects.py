"""Bounded project files, conflict-safe saves and actual frozen SDK execution."""
import json
from pathlib import Path
import threading
import unittest
from unittest.mock import patch
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from test_python_runs import PythonRunCase
from test_experiments import HAS_FQX
from workspace_server.projects import Projects, ProjectConflict, read_at, DOCUMENT_LIMIT
from workspace_server.http import create_server
from workspace_server.bridge import WorkspaceBridge

class ProjectTests(PythonRunCase):
    def setUp(self):
        super().setUp()
        self.projects = self.runs.projects
        self.project = self.projects.open('experiments/bell', create=True)
        self.identity = self.project['id']
    def file(self, path, source): return self.projects.write(self.identity, path, source)
    def test_empty_folder_action_is_scoped_exclusive_and_keeps_source_hash(self):
        def create(path):
            return self.projects.file_action(self.identity, dict(action='mkdir', path=path))
        create('src/examples')
        tree = self.projects.tree(self.identity)
        self.assertEqual(tree['folders'], ['src', 'src/examples'])
        self.assertEqual(tree['files'], [])
        self.assertEqual(tree['snapshot_hash'], self.project['snapshot_hash'])
        with self.assertRaises(ProjectConflict):
            create('src/examples')
        root = Path(self.project['root'])
        (root / 'linked').symlink_to(self.temp.name, target_is_directory=True)
        for path in ('../bad', '/bad', 'linked/bad', '.private', 'src/../bad'):
            with self.assertRaises((ValueError, OSError)):
                create(path)
        self.assertFalse((Path(self.temp.name) / 'bad').exists())
        self.assertNotIn('linked', self.projects.tree(self.identity)['folders'])

    def test_documents_are_not_quantum_sources(self):
        root = Path(self.project['root'])
        self.file('main.py', 'print(1)')
        before = self.projects.tree(self.identity)
        path = root / 'view.tsx'
        path.write_bytes(b'const x = 1;\r\n')
        path.chmod(0o750)
        tree = self.projects.tree(self.identity)
        self.assertEqual(tree['snapshot_hash'], before['snapshot_hash'])
        self.assertEqual(tree['documents'][0]['path'], path.name)
        self.assertEqual(self.projects.browse(self.identity, query='view')['files'][0]['kind'], 'document')
        file = self.projects.read(self.identity, path.name, document=True)
        self.assertEqual(file['source'], 'const x = 1;\r\n')
        def save(source, revision=file['revision']):
            return self.projects.write(self.identity, path.name, source, revision, document=True)
        for invalid in ('\x00', 'a'*(DOCUMENT_LIMIT + 1)):
            with self.assertRaises(ValueError):
                save(invalid)
        with self.assertRaises(ValueError):
            save('x', None)
        save('const x = 2;\r\n')
        self.assertEqual(path.stat().st_mode & 0o777, 0o750)
        with self.assertRaises(ProjectConflict):
            save('stale')
        self.assertEqual(path.read_bytes(), b'const x = 2;\r\n')
        self.assertEqual(self.projects.tree(self.identity, sources=True)['sources'], {'main.py':'print(1)'})
        with self.assertRaises(ValueError):
            self.projects.read(self.identity, path.name)
        (root / 'link.ts').symlink_to(path)
        (root / 'binary.js').write_bytes(b'a\0b')
        for name in ('../view.tsx', '.secret.md', 'link.ts', 'binary.js', 'a.fqx', 'a.sh'):
            with self.assertRaises((ValueError, OSError)):
                self.projects.read(self.identity, name, document=True)

    def test_large_document_boundary_keeps_quantum_limits(self):
        path = Path(self.project['root']) / 'large.md'
        path.write_bytes(b'a' * DOCUMENT_LIMIT)
        first = self.projects.read(self.identity, path.name, document=True)
        self.assertEqual(len(first['source']), 2 * 1024 * 1024)
        revision = first['revision']
        self.assertEqual(self.projects.read(self.identity, path.name, document=True, revision=revision),
                         {'revision': revision})
        text = '界' * (DOCUMENT_LIMIT // 3) + 'ab'
        self.assertEqual(len(text.encode()), DOCUMENT_LIMIT)
        saved = self.projects.write(self.identity, path.name, text, revision, document=True)
        self.assertEqual(path.read_text(), text)
        with self.assertRaises(ProjectConflict):
            self.projects.write(self.identity, path.name, 'stale', revision, document=True)
        with self.assertRaises(ValueError):
            self.projects.write(self.identity, path.name, text + '1', saved['revision'], document=True)
        self.assertEqual(path.read_text(), text)
        path.write_text(text + '1')
        with self.assertRaisesRegex(ValueError, '2 MiB'):
            self.projects.read(self.identity, path.name, document=True)
        for name in ('main.py', 'circuit.qasm'):
            with self.assertRaises(ValueError):
                self.file(name, 'x'*32769)
            original = self.file(name, 'x'*32768)
            text = '量'*11000
            saved = self.projects.write(self.identity, name, text, original['revision'], document=True)
            self.assertEqual(saved['source'], text)
            with self.assertRaises(ProjectConflict):
                self.projects.write(self.identity, name, 'stale', original['revision'], document=True)
            with self.assertRaises(ValueError):
                self.projects.read(self.identity, name)
            with self.assertRaises(ValueError):
                self.projects.snapshot(self.identity, name)
            self.projects.write(self.identity, name, 'x', saved['revision'], document=True)
            self.assertEqual(self.projects.read(self.identity, name)['source'], 'x')

    def test_incremental_directory_pages_and_snapshot_boundary(self):
        root = Path(self.project['root'])
        folder = root / 'bulk'
        folder.mkdir()
        for n in range(150):
            (folder / f'{n:03}.py').write_text(str(n))
        (folder / '.private.py').write_text('hidden')
        (root / 'link').symlink_to(folder, target_is_directory=True)
        (folder / 'linked.py').symlink_to(folder / '001.py')
        browse = self.projects.browse
        with patch('workspace_server.projects.read_at', wraps=read_at) as reads:
            self.assertEqual(browse(self.identity)['folders'], ['bulk'])
            self.assertEqual(len(browse(self.identity, names=True)['paths']), 150)
            self.assertEqual(reads.call_count, 0)
            page = browse(self.identity, 'bulk', limit=5)
            self.assertEqual(page['total'], 150)
            self.assertEqual(reads.call_count, 5)
            version = page['version']
            self.assertEqual(browse(self.identity, 'bulk', limit=5, version=version), {'version': version})
            self.assertEqual(reads.call_count, 5)
            (folder / '000.py').write_text('changed')
            updated = browse(self.identity, 'bulk', limit=5, version=version)
            self.assertNotEqual(updated['files'][0]['revision'], page['files'][0]['revision'])
            self.assertEqual(reads.call_count, 6)
            tail = browse(self.identity, 'bulk', offset=145, limit=5, reveal='bulk/001.py')
            self.assertEqual([f['path'] for f in tail['files']],
                             [f'bulk/{n:03}.py' for n in range(145, 150)] + ['bulk/001.py'])
            self.assertEqual(len(browse(self.identity, 'bulk', limit=5, reveal='bulk/linked.py')['files']), 5)
            (folder / '149.py').rename(folder / 'new.py')
            self.assertEqual(browse(self.identity, query='NEW')['files'][0]['path'], 'bulk/new.py')
            (folder / 'new.py').unlink()
            self.assertEqual(browse(self.identity, query='new')['total'], 0)
        for path in ('link', '../'):
            with self.assertRaises((ValueError, OSError)):
                browse(self.identity, path)
        with self.assertRaisesRegex(ValueError, 'smaller project'):
            self.projects.snapshot(self.identity, 'bulk/000.py')

    def test_bounded_search_resumes_after_skips_and_byte_limit(self):
        root = Path(self.project['root'])
        (root / 'big.md').write_bytes(b'x' * DOCUMENT_LIMIT)
        (root / 'last.md').write_text('last')
        paths = ['missing.md', 'big.md', 'last.md']
        def batch(paths):
            return self.projects.search_files(self.identity, paths, documents=True, bounded=True)
        result = batch(paths)
        self.assertEqual(result['skipped'], ['missing.md'])
        self.assertEqual([file['path'] for file in result['files']], ['big.md'])
        consumed = len(result['skipped']) + len(result['files'])
        self.assertEqual(batch(paths[consumed:])['files'][0]['source'], 'last')

    def test_large_subfolder_does_not_hide_root_siblings(self):
        root = Path(self.project['root'])
        (root / 'aaa').mkdir()
        for i in range(130):
            (root / 'aaa' / f'{i}.py').touch()
        (root / 'main.py').touch()
        (root / 'zzz').mkdir()
        (root / 'README.md').write_text('overview')
        with patch.object(self.projects, '_document_entry') as entry:
            tree = self.projects.tree(self.identity)
            entry.assert_not_called()
        self.assertTrue(tree['truncated'])
        self.assertEqual(len(tree['files']), 128)
        self.assertIn('main.py', [item['path'] for item in tree['files']])
        self.assertIn('zzz', tree['folders'])

    def test_folder_picker_is_shallow_and_does_not_register_or_follow_links(self):
        root = Path(self.temp.name) / 'experiments'
        for name in ['Alpha', '.private', 'node_modules', 'bell/nested']:
            (root / name).mkdir()
        (root / 'linked').symlink_to(self.temp.name, target_is_directory=True)
        (root / 'file.py').touch()
        before = self.projects.list()
        self.assertEqual(self.projects.folders('experiments'), {'folders':['Alpha','bell'], 'truncated':False})
        self.assertEqual(self.projects.list(), before)
        for path in ['..', '/tmp', 'experiments/linked', 'experiments/.private']:
            with self.assertRaises((ValueError,OSError)):
                self.projects.folders(path)

    @patch.object(Projects, 'native_picker', True)
    @patch('workspace_server.projects.subprocess.run')
    def test_native_picker_validates_selection_before_returning_it(self, run):
        root = self.projects.root
        before = self.projects.list()
        pick = self.projects.pick_folder
        run.return_value.stdout = '\n'
        self.assertEqual(pick('.'), {'path': None})
        run.return_value.stdout = str(root / 'experiments/bell') + '/\n'
        self.assertEqual(pick('experiments'), {'path': 'experiments/bell'})
        self.assertEqual(run.call_args.args[0][-2], str(root / 'experiments'))
        run.return_value.stdout = str(root.parent)
        self.assertEqual(pick('.'), {'outside': True})
        (root / 'link').symlink_to(root.parent, target_is_directory=True)
        run.return_value.stdout = str(root / 'link')
        with self.assertRaises(ValueError):
            pick('.')
        with self.assertRaises(ValueError):
            pick('../outside')
        self.assertEqual(run.call_count, 4)
        self.assertEqual(self.projects.list(), before)

    def test_explicit_creation_does_not_reopen_an_existing_project(self):
        with self.assertRaises(ProjectConflict):
            self.projects.open('experiments/bell', create=True, exclusive=True)
        self.assertEqual(self.projects.open('experiments/bell', create=True)['id'], self.identity)
        self.assertEqual(self.projects.open('new/project', create=True, exclusive=True)['path'], 'new/project')

    def test_folder_picker_bounds_results(self):
        for i in range(260):
            (Path(self.project['root']) / str(i)).mkdir()
        page = self.projects.folders('experiments/bell')
        self.assertEqual(len(page['folders']),256)
        self.assertTrue(page['truncated'])

    def test_document_actions_preserve_scope_revisions_and_snapshots(self):
        project = self.projects
        key = self.identity
        original = project.tree(key)['snapshot_hash']
        body = '量子' * 10000
        doc = project.create_document(key, 'view.ts', body)
        with self.assertRaises(ProjectConflict):
            project.create_document(key, 'view.ts', '')
        for path in ('secret.fqx', '../bad.js', '.env', 'x.sh', 'main.py'):
            with self.assertRaises(ValueError):
                project.create_document(key, path, '')
        def apply(action, path, **kw):
            return project.file_action(key, dict(action=action, path=path,
                expected_revision=doc['revision'], **kw))
        self.assertEqual(project.tree(key)['documents'][0]['revision'], doc['revision'])
        self.assertEqual(apply('move','view.ts',target='src/new.ts')['file']['source'],body)
        receipt=apply('trash','src/new.ts')
        restored=apply('restore','src/new.ts',token=receipt['token'])
        self.assertEqual(restored['file']['source'],body)
        self.assertEqual(project.tree(key)['snapshot_hash'],original)
        project.write(key,'src/new.ts','changed',doc['revision'],document=True)
        with self.assertRaises(ProjectConflict):
            apply('trash','src/new.ts')
        self.assertEqual(project.read(key,'src/new.ts',document=True)['source'],'changed')

    def test_reversible_file_actions_require_current_revision_and_free_destination(self):
        file = self.file('main.py', 'print(7)')
        self.file('occupied.py', 'keep')
        def apply(action, path='main.py', **options):
            return self.projects.file_action(self.identity, dict(
                action=action, path=path, expected_revision=file['revision'], **options))
        with self.assertRaises(ProjectConflict):
            apply('move', target='occupied.py')
        for target in ('../out.py', 'x.qasm', '.hidden.py', 'main.py'):
            with self.assertRaises(ValueError):
                apply('move', target=target)
        self.assertEqual(apply('move', target='src/new.py')['file']['source'], 'print(7)')
        token = apply('trash', 'src/new.py')['token']
        self.assertEqual([f['path'] for f in self.projects.tree(self.identity)['files']], ['occupied.py'])
        self.assertEqual(self.projects.file_action(self.identity, {'action': 'list'})['files'],
                         [dict(token=token, path='src/new.py', revision=file['revision'])])
        with self.assertRaises(ProjectConflict):
            apply('restore', 'other.py', token=token)
        apply('restore', 'src/new.py', token=token)
        self.projects.write(self.identity, 'src/new.py', 'changed', file['revision'])
        with self.assertRaises(ProjectConflict):
            apply('trash', 'src/new.py')
        self.assertEqual(self.projects.read(self.identity, 'src/new.py')['source'], 'changed')
        self.assertEqual(self.projects.read(self.identity, 'occupied.py')['source'], 'keep')

    def test_path_confinement_and_symlinks(self):
        for name in ('../outside', '/tmp/outside', 'a/../b', '.git', 'a//b', 'a\\b', 'node_modules/demo'):
            with self.assertRaises((ValueError, OSError)): self.projects.open(name, create=True)
        for name in ('../a.py', '/a.py', '.env.py', 'node_modules/a.py', 'a.txt'):
            with self.assertRaises((ValueError, OSError)): self.file(name, 'secret')
        root = Path(self.project['root'])
        (root/'external.py').symlink_to(Path(self.temp.name)/'outside.py')
        with self.assertRaises(OSError): self.projects.read(self.identity, 'external.py')
        self.assertFalse(any(item['path']=='external.py' for item in self.projects.tree(self.identity)['files']))
        (root/'linked').symlink_to(Path(self.temp.name), target_is_directory=True)
        with self.assertRaises(OSError): self.file('linked/escape.py', 'outside')
        with self.assertRaises(ValueError): self.file('large.py', 'x'*32769)
    def test_revision_checked_save_and_recoverable_previous_bytes(self):
        first = self.file('src/main.py', 'print(1)')
        with self.assertRaises(ProjectConflict): self.file('src/main.py', 'overwrite')
        second = self.projects.write(self.identity, 'src/main.py', 'print(2)', first['revision'])
        with self.assertRaises(ProjectConflict): self.projects.write(self.identity, 'src/main.py', 'old draft', first['revision'])
        self.assertEqual(self.projects.read(self.identity,'src/main.py')['source'],'print(2)')
        self.assertEqual([path.read_bytes() for path in self.projects.backups.iterdir()],[b'print(1)'])
        reopened = Projects(self.settings)
        self.assertEqual(reopened.read(self.identity,'src/main.py')['revision'],second['revision'])
    def test_only_bounded_source_inputs_enter_snapshots(self):
        self.file('main.py','print(1)'); self.file('helper.py','VALUE=1')
        root=Path(self.project['root'])
        (root/'old.fqx').write_bytes(b'old output'); (root/'.env').write_text('secret')
        (root/'node_modules').mkdir(); (root/'node_modules'/'private.py').write_text('secret')
        self.assertEqual(set(self.projects.snapshot(self.identity,'main.py')['files']),{'main.py','helper.py'})
        with self.assertRaises(ProjectConflict): self.projects.snapshot(self.identity,'main.py',expected_hash='stale')
        with self.assertRaises(ProjectConflict): self.projects.snapshot(self.identity,'main.py',expected_revision='stale')
        for i in range(64): self.file('part%d.py'%i,'# file')
        with self.assertRaisesRegex(ValueError,'smaller project'): self.projects.snapshot(self.identity,'main.py')
    def test_truncated_project_runs_only_frozen_entry_dependencies(self):
        root = Path(self.project['root'])
        for i in range(150):
            (root / f'other{i}.py').write_text('ignored')
        entry = self.file('src/demo.py', 'print(0)')
        self.file('src/pkg/__init__.py', 'from .values import ANSWER')
        self.file('src/pkg/values.py', 'ANSWER = 42')
        self.file('src/pkg/unrelated.py', 'unused')
        draft = 'from pkg import ANSWER\nprint(ANSWER)'
        run = self.runs.submit_project(dict(project_id=self.identity, entry='src/demo.py',
                                            expected_revision=entry['revision'], source=draft))
        result = self.wait(run['id'])
        self.assertEqual(result['status'], 'completed', result)
        self.assertEqual(''.join(item['text'] for item in result['logs']).strip(), '42')
        self.assertEqual(result['project']['scope'], 'imports')
        self.assertEqual({f['path'] for f in result['project']['files']},
                         {'src/demo.py', 'src/pkg/__init__.py', 'src/pkg/values.py'})
        self.assertNotEqual(result['project']['disk_hash'], result['project']['snapshot_hash'])
        with self.assertRaises(ProjectConflict):
            self.projects.snapshot(self.identity, 'src/demo.py', expected_revision='stale')
        with self.assertRaisesRegex(ValueError, 'smaller project'):
            self.projects.snapshot(self.identity, 'src/demo.py', expected_revision=entry['revision'], expected_hash='whole')
        with self.assertRaisesRegex(ValueError, 'Dynamic imports'):
            self.projects.snapshot(self.identity, 'src/demo.py', '__import__("pkg")', entry['revision'])
        with self.assertRaisesRegex(ValueError, 'exceed'):
            self.projects.snapshot(self.identity, 'src/demo.py', '\n'.join(f'import other{i}' for i in range(65)), entry['revision'])
        (root / 'src' / 'linked.py').symlink_to(root / 'other0.py')
        with self.assertRaises((ValueError, OSError)):
            self.projects.snapshot(self.identity, 'src/demo.py', 'import linked', entry['revision'])

    def test_queued_execution_uses_frozen_dependencies(self):
        entry=self.file('src/experiment.py','from helper import VALUE\nprint(VALUE)')
        helper=self.file('src/helper.py','VALUE=7')
        entered,release=threading.Event(),threading.Event(); command=self.runs.command
        def held(**kwargs): entered.set();release.wait(5);return command(**kwargs)
        with patch.object(self.runs,'command',held):
            run=self.runs.submit_project({'project_id':self.identity,'entry':'src/experiment.py','expected_revision':entry['revision']})
            self.assertTrue(entered.wait(3))
            self.projects.write(self.identity,'src/helper.py','VALUE=99',helper['revision'])
            release.set(); result=self.wait(run['id'])
        self.assertEqual(result['status'],'completed',result)
        self.assertEqual(''.join(item['text'] for item in result['logs']).strip(),'7')
        self.assertNotEqual(result['project']['disk_hash'],self.projects.tree(self.identity)['snapshot_hash'])
        saved=self.settings.database_path.parent/'python-inputs'/(run['id']+'.json')
        self.assertEqual(json.loads(saved.read_text())['files']['src/helper.py'],'VALUE=7')
        self.assertFalse(Path(result['runtime']['cwd']).exists())
    def test_native_project_operations_are_revision_bound_and_idempotent(self):
        self.file('main.py','print("native project")')
        bridge=WorkspaceBridge(self.settings,self.quantum,self.runs)
        context={'client':'project-client','session':'native-session'}
        bridge.publish({**context,'source':'print(1)','name':'main','language':'python','page':'model'})
        inspected=bridge.act({**context,'operation':'project.inspect','project_id':self.identity})
        action={**context,'operation':'project.run','request_id':'project-run','project_id':self.identity,'entry':'main.py','expected_hash':inspected['snapshot_hash']}
        run=bridge.act(action)['python_run']
        self.assertEqual(bridge.act(action)['python_run']['id'],run['id'])
        self.assertEqual(self.wait(run['id'])['status'],'completed')
        self.assertEqual(len(self.runs.store.list()),1)
    def test_http_origin_and_save_conflicts(self):
        server=create_server(self.settings,self.quantum)
        threading.Thread(target=server.serve_forever,daemon=True).start()
        base='http://127.0.0.1:%d'%server.server_port
        def request(path,data=None,origin=None):
            headers={'Content-Type':'application/json'}
            if origin:headers['Origin']=origin
            return urlopen(Request(base+path,data=None if data is None else json.dumps(data).encode(),headers=headers))
        try:
            with self.assertRaises(HTTPError) as error:request('/api/projects',{'path':'.'},'https://example.com')
            self.assertEqual(error.exception.code,403)
            with request('/api/projects',{'path':'http-project','create':True}) as response:project=json.load(response)
            route='/api/projects/'+project['id']+'/file'
            with request(route,{'path':'main.py','source':'print(1)'}) as response:first=json.load(response)
            with self.assertRaises(HTTPError) as error:request(route,{'path':'main.py','source':'overwrite'})
            self.assertEqual(error.exception.code,409)
            with request(route+'?path=main.py') as response:self.assertEqual(json.load(response)['revision'],first['revision'])
            with request(route+'?path=main.py&revision='+first['revision']) as response:
                self.assertEqual(json.load(response), {'revision': first['revision']})
            search = '/api/projects/' + project['id'] + '/search-files'
            (Path(project['root']) / 'link.py').symlink_to(Path(project['root']) / 'main.py')
            invalid = ['../main.py', 'link.py', '.env', 'bell.fqx', 'missing.py']
            with request(search, {'paths': ['main.py', *invalid]}) as response:
                batch = json.load(response)
                self.assertEqual(batch['skipped'], invalid)
                self.assertEqual([f['revision'] for f in batch['files']], [first['revision']])
            with self.assertRaises(HTTPError) as error:
                request(search, {'paths': ['main.py'] * 33})
            self.assertEqual(error.exception.code, 400)
        finally:server.shutdown();server.server_close()
    @unittest.skipUnless(HAS_FQX,'Requires FlagQuantum save/load')
    def test_real_sdk_artifact_binds_all_project_input_versions(self):
        self.file('helper.py','def prepare(fq):\n    return fq.Circuit(2).h(0).cx(0,1)')
        entry=self.file('main.py','import flagquantum as fq\nfrom helper import prepare\nresult=fq.run(prepare(fq),outputs=fq.counts(),options=fq.ExecutionOptions(shots=128,seed=42))\nfq.save("bell.fqx",result.plan,result=result)')
        run=self.wait(self.runs.submit_project({'project_id':self.identity,'entry':'main.py','expected_revision':entry['revision']})['id'])
        self.assertEqual(run['status'],'completed',run)
        self.assertEqual(len(run['experiments']),1,run)
        record=self.runs.experiments.get(run['experiments'][0]['id'])
        self.assertEqual(record['program']['origin']['project'],run['project'])
        self.assertEqual(record['job']['origin']['project'],run['project'])
        self.assertEqual({item['path'] for item in run['project']['files']},{'main.py','helper.py'})
        self.assertEqual(set(record['job']['result']['counts']),{'00','11'})
