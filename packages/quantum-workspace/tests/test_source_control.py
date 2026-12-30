from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch
import subprocess

from workspace_server.projects import Projects, ProjectConflict
from workspace_server.reviews import Reviews
from workspace_server.source_control import SourceControl


class ControlTest(TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name).resolve()
        self.settings = SimpleNamespace(agent_cwd=root, database_path=root/'test.db')
        self.projects = Projects(self.settings)
        project = self.projects.open('demo', True)
        self.id = project['id']
        self.root = Path(project['root'])
        self.control = SourceControl(Reviews(self.settings, self.projects))
        self.a = self.root/'a file.py'
        self.b = self.root/'b.qasm'
        self.a.write_text('old')
        self.b.write_text('old b')

    def run_control(self, action='status', **data):
        return self.control.handle(self.id, dict(action=action, **data))

    def git(self, *args):
        return subprocess.check_output(['git','-C',str(self.root), *args]).decode().strip()

    def test_git_boundaries(self):
        self.git('init','-q')
        git = self.run_control()['git']
        self.assertEqual(len(git['changes']),2)
        self.run_control('stage', token=git['token'],paths=[self.a.name])
        self.assertEqual(self.git('show',':a file.py'),'old')
        self.run_control('unstage', token=self.run_control()['git']['token'],paths=[self.a.name])
        self.assertEqual(self.git('ls-files'),'')
        self.git('add','--',self.a.name)
        self.git('-c','user.email=test@example.invalid','-c','user.name=Test','-c','commit.gpgsign=false','commit','-qm','base')
        self.a.write_text('new')
        git=self.run_control()['git']
        self.assertEqual(git['changes'][0]['before'],'old')
        with self.assertRaises(ValueError):
            self.run_control('stage',token=git['token'],paths=['../outside.py'])
        self.a.write_text('newer')
        with self.assertRaises(ProjectConflict):
            self.run_control('stage',token=git['token'],paths=[self.a.name])
        self.run_control('stage',token=self.run_control()['git']['token'],paths=[self.a.name])
        self.run_control('unstage',token=self.run_control()['git']['token'],paths=[self.a.name])
        self.assertEqual(self.a.read_text(),'newer')
        self.assertEqual(self.git('diff','--cached'),'')

    def test_line_stage_and_unstage_preserve_disk_and_other_edits(self):
        self.git('init', '-q')
        self.a.write_bytes(b'first\nold\nlast')
        self.git('add', '--', self.a.name)
        self.git('-c', 'user.email=test@example.invalid', '-c', 'user.name=Test',
                 '-c', 'commit.gpgsign=false', 'commit', '-qm', 'base')
        self.a.write_bytes(b'first\nnew\nextra\nlast')
        def update(action, lines):
            self.run_control(action, token=self.run_control()['git']['token'],
                             paths=[self.a.name], lines=lines)
        for invalid in ([], [1], [2, 2], [True], [-99]):
            with self.assertRaises(ValueError):
                update('stage', invalid)
        stale = self.run_control()['git']['token']
        update('stage', [-2, 2])
        self.assertEqual(self.git('show', ':a file.py'), 'first\nnew\nlast')
        with self.assertRaises(ProjectConflict):
            self.run_control('stage', token=stale, paths=[self.a.name], lines=[3])
        update('stage', [3])
        update('unstage', [3])
        self.assertEqual(self.git('show', ':a file.py'), 'first\nnew\nlast')
        update('unstage', [-2, 2])
        self.assertEqual(self.git('diff', '--cached'), '')
        self.assertEqual(self.a.read_bytes(), b'first\nnew\nextra\nlast')

    def test_git_only_sources_are_scoped_and_binary_blobs_are_excluded(self):
        self.git('init', '-q')
        name = '源 code.tsx'
        (self.root / name).write_text('unchanged\n')
        (self.root / 'binary.ts').write_bytes(b'\0data')
        (self.root / 'big.css').write_bytes(b'a'*(2 * 1024 * 1024 + 1))
        self.git('add', '--', name, 'binary.ts', 'big.css')
        (self.root / name).write_text('unchanged\nnew\n')
        (self.root / 'binary.ts').write_text('plain')
        (self.root / 'big.css').write_text('small')
        (self.root / 'link.md').symlink_to(self.a)
        git = self.run_control()['git']
        paths = {row['path'] for row in git['changes']}
        self.assertEqual(paths, {name, self.a.name, self.b.name})
        self.run_control('stage', token=git['token'], paths=[name], lines=[2])
        self.assertEqual(self.git('show', ':'+name), 'unchanged\nnew')
        self.assertNotIn(name, self.projects.tree(self.id, sources=True)['sources'])
        with self.assertRaises(ValueError):
            self.projects.read(self.id, name)

    def test_large_git_review_is_lazy_and_revision_checked(self):
        self.git('init', '-q')
        file = self.root / 'large file.tsx'
        prefix = '// 重复\n' * 40000
        base = prefix + 'old\nend\n'
        file.write_text(base)
        self.git('add', '--', file.name)
        self.git('-c', 'user.email=test@example.invalid', '-c', 'user.name=Test',
                 '-c', 'commit.gpgsign=false', 'commit', '-qm', 'initial')
        file.write_text(prefix + 'new\nend\nextra\n')
        def current(area):
            status = self.run_control()['git']
            row = next(r for r in status['changes'] if r['path'] == file.name and r['area'] == area)
            self.assertEqual((row['before'], row['after']), ('', ''))
            fetch = dict(path=file.name, area=area, revision=row['deferred'])
            return status['token'], fetch, self.run_control('diff', **fetch)
        token, request, detail = current('Changes')
        self.assertEqual(detail['before'], base)
        self.assertEqual(detail['ranges'], [[40000,40001,40000,40001],[40002,40002,40002,40003]])
        self.run_control('stage', paths=[file.name], token=token, lines=[-40001,40001])
        staged, _, detail = current('Staged')
        self.assertEqual(detail['after'], prefix + 'new\nend\n')
        with self.assertRaises(ProjectConflict):
            self.run_control('diff', **request)
        self.run_control('unstage', paths=[file.name], token=staged, lines=[-40001,40001])
        self.assertEqual(self.git('diff','--cached'), '')
        self.assertEqual(file.read_text(), prefix + 'new\nend\nextra\n')
        file.write_text(prefix + 'external\n')
        with self.assertRaises(ProjectConflict):
            self.run_control('stage', paths=[file.name], token=token, lines=[40001])
        with self.assertRaises(ValueError):
            self.run_control('diff', **{**request, 'path':'../bad.tsx'})

    def test_large_intent_to_add_has_no_index_preimage(self):
        self.git('init', '-q')
        file = self.root / 'intent.ts'
        file.write_text('// new\n' * 8000)
        self.git('add', '--intent-to-add', '--', file.name)
        git = self.run_control()['git']
        row = next(r for r in git['changes'] if r['path'] == file.name)
        self.assertEqual(row['area'], 'Changes')
        detail = self.run_control('diff', path=file.name, area='Changes', revision=row['deferred'])
        self.assertIsNone(detail['before'])
        self.assertEqual(detail['after'], file.read_text())
        self.run_control('stage', token=git['token'], paths=[file.name])
        self.assertEqual(self.git('show', ':intent.ts'), file.read_text().strip())

    def test_large_python_review_does_not_enlarge_execution_snapshot(self):
        self.git('init', '-q')
        self.a.write_bytes(b'x' * (2 * 1024 * 1024))
        self.b.write_bytes(b'x' * (2 * 1024 * 1024 + 1))
        status = self.run_control()['git']
        self.assertEqual(status['skipped'], 1)
        row, = status['changes']
        self.assertNotIn('reviewOnly', row)
        self.assertEqual(row['after'], '')
        detail = self.run_control('diff', path=self.a.name, area='Changes', revision=row['deferred'])
        self.assertEqual(len(detail['after']), 2 * 1024 * 1024)
        self.run_control('stage', token=status['token'], paths=[self.a.name])
        status = self.run_control()['git']
        self.assertTrue(status['changes'][0]['deferred'])
        self.run_control('unstage', token=status['token'], paths=[self.a.name])
        self.assertEqual(self.git('ls-files'), '')
        with self.assertRaises(ValueError):
            self.projects.snapshot(self.id, self.a.name)

    def test_line_endings_and_stale_disk(self):
        self.git('init', '-q')
        self.git('config', 'core.autocrlf', 'false')
        self.a.write_bytes(b'old\r\nlast\r\n')
        self.git('add', '--', self.a.name)
        self.a.write_bytes(b'new\r\nlast\r\n')
        stale = self.run_control()['git']['token']
        self.a.write_bytes(b'newer\r\nlast\r\n')
        with self.assertRaises(ProjectConflict):
            self.run_control('stage', token=stale, paths=[self.a.name], lines=[-1, 1])
        self.run_control('stage', token=self.run_control()['git']['token'],
                         paths=[self.a.name], lines=[-1, 1])
        def index():
            return subprocess.check_output(['git','-C',str(self.root),'show',':a file.py'])
        self.assertEqual(index(), b'newer\r\nlast\r\n')
        self.a.write_bytes(b'newer\r\nlast')
        self.run_control('stage', token=self.run_control()['git']['token'],
                         paths=[self.a.name], lines=[-2, 2])
        self.assertEqual(index(), b'newer\r\nlast')
        self.a.write_bytes(b'')
        self.run_control('stage', token=self.run_control()['git']['token'],
                         paths=[self.a.name], lines=[-1, -2])
        self.assertEqual(index(), b'')

    def test_git_line_in_nested_large_project(self):
        self.git('init', '-q')
        folder = self.root / 'nested'
        folder.mkdir()
        project = self.projects.open('demo/nested')
        name = 'z-last.py'
        target = folder / name
        target.write_text('')
        self.git('add', '--', 'nested/' + name)
        target.write_text('a\nb\n')
        for i in range(140):
            (folder / f'{i}.py').write_text('unchanged')
        (folder / '.gitignore').write_text('[0-9]*.py\n')
        status = self.control.handle(project['id'], {'action': 'status'})
        self.assertTrue(status['incomplete'])
        self.control.handle(project['id'], dict(action='stage', token=status['git']['token'],
                                                paths=[name], lines=[2]))
        self.assertEqual(self.git('show', ':nested/' + name), 'b')
        self.assertEqual(target.read_text(), 'a\nb\n')

    def test_rollback(self):
        self.run_control('save',hash=self.run_control()['hash'],label='base')
        self.a.write_text('new')
        self.b.unlink()
        extra=self.root/'extra.py'
        extra.write_text('keep')
        point=self.run_control()['points'][0]['id']
        before=self.run_control('preview',point=point)
        self.assertEqual(before['preserved'],['extra.py'])
        extra.write_text('changed')
        with self.assertRaises(ProjectConflict):
            self.run_control('restore',hash=before['hash'],point=point,paths=[self.a.name,self.b.name])
        self.assertEqual(self.a.read_text(),'new')
        self.run_control('restore',hash=self.run_control()['hash'],point=point,paths=[self.a.name,self.b.name])
        self.assertEqual((self.a.read_text(),self.b.read_text(),extra.read_text()),('old','old b','changed'))
        self.assertEqual(self.run_control()['points'][0]['label'],'Before restore')

    def test_failed_write_reverts_other_files(self):
        self.run_control('save',hash=self.run_control()['hash'],label='base')
        point=self.run_control()['points'][0]['id']
        self.a.write_text('a2')
        self.b.write_text('b2')
        write=self.projects.write
        def fault(identity,path,*args):
            if path==self.b.name: raise OSError('write denied')
            return write(identity,path,*args)
        with patch.object(self.projects,'write',fault), self.assertRaises(OSError):
            self.run_control('restore',hash=self.run_control()['hash'],point=point,paths=[self.a.name,self.b.name])
        self.assertEqual(self.a.read_text(),'a2')

    def test_chat_turn(self):
        for backend in ('dsh','codex'):
            def turn(action, **extra):
                return self.run_control('turn-'+action, session=backend, message='m', **extra)
            self.a.write_text('a\nb\nc\n')
            new=self.root/'new.py'
            turn('begin')
            self.a.write_text('A\nb\nC\n')
            turn('begin')
            self.b.unlink()
            new.write_text('new\n')
            turn('finish')
            changes=turn('show')['changes']
            summary = turn('list')['turns'][0]
            self.assertEqual(summary['paths'], [change['path'] for change in changes])
            self.assertNotIn('changes', summary)
            self.assertEqual([(c['added'],c['removed']) for c in changes], [(2,2),(0,1),(1,0)])
            turn('apply',status='review',picks=[[True,False],[False],[True]])
            self.assertEqual(self.a.read_text(),'A\nb\nc\n')
            self.assertEqual(self.b.read_text(),'old b')
            new.write_text('manual')
            with self.assertRaises(ProjectConflict):
                turn('restore',status='reviewed')
            self.assertEqual(self.a.read_text(),'A\nb\nc\n')
            new.write_text('new\n')
            turn('restore',status='reviewed')
            self.assertEqual(self.a.read_text(),'a\nb\nc\n')
            self.assertFalse(new.exists())
            turn('finish')
            self.assertEqual(turn('list')['turns'][0]['status'],'restored')
            with self.assertRaises(ProjectConflict):
                turn('restore',status='reviewed')

    def test_turn_isolation_and_no_changes(self):
        def turn(action, session='one', **extra):
            return self.run_control('turn-'+action, session=session, message='key', **extra)
        turn('begin')
        turn('finish')
        self.assertEqual(turn('list')['turns'], [])
        turn('begin')
        self.a.write_text('edited')
        turn('finish')
        self.assertEqual(turn('list', 'two')['turns'], [])
        with self.assertRaises(ProjectConflict):
            turn('restore','two',status='review')
        with self.assertRaises(ValueError):
            turn('apply',status='review',picks=[[0]])
        turn('apply',status='review',picks=[[True]])
        self.b.write_text('unrelated')
        turn('restore',status='reviewed')
        self.assertEqual(self.a.read_text(),'old')
        self.assertEqual(self.b.read_text(),'unrelated')

    def test_range_restore_checks_all_turns_before_writing(self):
        first = dict(session='chat', message='one')
        second = dict(session='chat', message='two')
        path = self.root / 'solver.py'
        added = self.root / 'created.py'
        path.write_text('original')
        self.run_control('turn-begin', **first)
        path.write_text('one')
        self.run_control('turn-finish', **first)
        stale = self.run_control('turn-preview-range', **first)
        self.run_control('turn-begin', **second)
        path.write_text('two')
        added.write_text('test')
        self.run_control('turn-finish', **second)
        preview = self.run_control('turn-preview-range', **first)
        self.assertEqual(preview['removed'], ['created.py'])
        with self.assertRaises(ProjectConflict):
            self.run_control('turn-restore-range', token=stale['token'], **first)
        path.write_text('external')
        with self.assertRaises(ProjectConflict):
            self.run_control('turn-restore-range', token=preview['token'], **first)
        self.assertEqual(added.read_text(), 'test')
        path.write_text('two')
        self.run_control('turn-restore-range', token=preview['token'], **first)
        self.assertEqual(path.read_text(), 'original')
        self.assertFalse(added.exists())
        self.assertEqual([t['status'] for t in self.run_control('turn-list', **first)['turns']],
                         ['restored', 'restored'])

    def test_turn_can_review_beyond_the_explorer_and_execution_limits(self):
        data = dict(session='large', message='edit')
        for i in range(140):
            (self.root / f'file_{i}.py').write_text('pass')
        for i in range(1025):
            (self.root / f'other_{i}.txt').touch()
        large = self.root / 'reference.py'
        large.write_text('x' * 33000)
        nested = self.root / 'nested'
        nested.mkdir()
        edited = nested / 'last.py'
        edited.write_text('before')
        self.assertTrue(self.projects.tree(self.id)['truncated'])
        self.run_control('turn-begin', **data)
        edited.write_text('after')
        self.run_control('turn-finish', **data)
        with patch('workspace_server.turn_reviews.capture', side_effect=AssertionError):
            self.assertEqual(self.run_control('turn-list', **data)['turns'][0]['paths'], ['nested/last.py'])
            self.assertEqual(self.run_control('turn-show', **data)['changes'][0]['before'], 'before')
        self.run_control('turn-restore', status='review', **data)
        self.assertEqual(edited.read_text(), 'before')
        self.assertEqual(large.read_text(), 'x' * 33000)
        self.assertTrue(self.projects.tree(self.id)['truncated'])

    def test_turn_never_treats_an_oversized_edit_as_file_creation_or_deletion(self):
        for i, (before, after) in enumerate([('a', 'b' * 33000), ('b' * 33000, 'a'),
                                            ('b' * 33000, 'c' * 33000), ('b' * 33000, None)]):
            data = dict(session='guard', message=str(i))
            self.a.write_text(before)
            self.run_control('turn-begin', **data)
            if after is None:
                self.a.unlink()
            else:
                self.a.write_text(after)
            with self.assertRaisesRegex(ValueError, '32 KiB review limit'):
                self.run_control('turn-finish', **data)
            self.assertEqual(self.run_control('turn-list', **data)['turns'], [])
            with self.assertRaises(ValueError):
                self.run_control('turn-restore', status='review', **data)
            self.assertEqual(self.a.read_text() if self.a.exists() else None, after)

    def test_recovery_only_finishes_the_matching_latest_pending_checkpoint_once(self):
        older = dict(session='chat', message='first')
        latest = dict(session='chat', message='second')
        self.run_control('turn-begin', **older)
        self.a.write_text('first edit')
        self.run_control('turn-begin', **latest)
        self.a.write_text('second edit')
        self.run_control('turn-finish', recover=True, **older)
        self.run_control('turn-finish', recover=True, session='other', message='second')
        self.assertEqual(self.run_control('turn-list', **latest)['turns'], [])
        self.run_control('turn-finish', recover=True, **latest)
        self.a.write_text('later edit')
        self.run_control('turn-finish', recover=True, **latest)
        changes = self.run_control('turn-show', **latest)['changes']
        self.assertEqual([(c['before'], c['after']) for c in changes], [('first edit', 'second edit')])
        self.assertEqual(self.a.read_text(), 'later edit')

    def test_turn_restores_mixed_document_changes_and_rejects_later_edits(self):
        data = dict(session='mixed', message='m')
        existing, created, removed = [self.root / name for name in ('view.tsx', 'new.css', 'notes.md')]
        existing.write_text('old view')
        removed.write_text('notes')
        self.run_control('turn-begin', **data)
        existing.write_text('new view')
        removed.unlink()
        created.write_text('style')
        self.a.write_text('new python')
        self.run_control('turn-finish', **data)
        existing.write_text('manual edit')
        with self.assertRaises(ProjectConflict):
            self.run_control('turn-restore', status='review', **data)
        self.assertEqual(self.a.read_text(), 'new python')
        existing.write_text('new view')
        self.run_control('turn-restore', status='review', **data)
        self.assertEqual(existing.read_text(), 'old view')
        self.assertEqual(removed.read_text(), 'notes')
        self.assertFalse(created.exists())
        self.assertEqual(self.a.read_text(), 'old')

    def test_turn_scan_bounds_and_ignored_paths(self):
        data = dict(session='bounded', message='m')
        for name in ['.hidden', 'vendor', 'node_modules']:
            directory = self.root / name
            directory.mkdir()
            (directory / 'bad.py').write_bytes(b'\xff')
        (self.root / 'link.py').symlink_to(self.a)
        for key in ['TURN_ENTRY_LIMIT', 'TURN_FILE_LIMIT', 'TURN_BYTE_LIMIT']:
            with patch('workspace_server.turn_reviews.' + key, 1), self.assertRaisesRegex(ValueError, 'exceeds'):
                self.run_control('turn-begin', **data)
        self.run_control('turn-begin', **data)
        self.a.write_text('changed')
        self.run_control('turn-finish', **data)
        self.assertEqual(self.run_control('turn-list', **data)['turns'][0]['paths'], ['a file.py'])
        self.a.write_text('x' * 33000)
        with self.assertRaises(ProjectConflict):
            self.run_control('turn-restore', status='review', **data)
        self.assertEqual(self.a.read_text(), 'x' * 33000)

    def test_incomplete_turn_cannot_offer_a_partial_restore(self):
        data = dict(session='limits', message='m')
        self.run_control('turn-begin', **data)
        self.a.write_text('edited')
        self.b.write_bytes(b'\xff')
        with self.assertRaisesRegex(ValueError, 'b.qasm'):
            self.run_control('turn-finish', **data)
        self.b.write_text('old b')
        for i in range(128):
            (self.root / f'new{i}.py').write_text('new')
        with self.assertRaisesRegex(ValueError, '128 source files'):
            self.run_control('turn-finish', **data)
        self.assertEqual(self.run_control('turn-list', **data)['turns'], [])
        self.assertEqual(self.a.read_text(), 'edited')

    def test_review_block_uses_disk_and_review_versions(self):
        turn = dict(session='inline', message='turn')
        self.a.write_text('first\ncontext\nlast')
        self.run_control('turn-begin', **turn)
        self.a.write_text('first agent\nextra\ncontext\nlast agent')
        self.b.write_text('agent b')
        self.run_control('turn-finish', **turn)

        def decide(block, keep, **extra):
            params = dict(turn, file=0, path=self.a.name, block=block, keep=keep, status='review',
                          revision=self.projects.read(self.id, self.a.name)['revision'])
            return self.run_control('turn-block', **dict(params, **extra))

        for index in [-1, True, 2]:
            with self.assertRaises(ValueError):
                decide(index, True)
        with self.assertRaises(ProjectConflict):
            decide(0, False, revision='stale')
        first = decide(0, False)
        self.assertEqual(self.a.read_text(), 'first\ncontext\nlast agent')
        self.assertEqual(self.b.read_text(), 'agent b')
        with self.assertRaises(ProjectConflict):
            decide(1, True)
        self.a.write_text('manual')
        with self.assertRaises(ProjectConflict):
            decide(1, False, blockVersion=first['blockVersion'])
        self.assertEqual(self.a.read_text(), 'manual')
        self.a.write_text(first['file']['source'])
        second = decide(1, True, blockVersion=first['blockVersion'])
        self.assertEqual(second['status'], 'review')
        self.assertEqual(self.run_control('turn-list', **turn)['turns'][0]['pendingPaths'], [self.b.name])
        with self.assertRaises(ProjectConflict):
            self.run_control('turn-apply', **turn, status='review', picks=[[True, True], [False]])
        self.run_control('turn-apply', **turn, status='review', picks=[[False, True], [False]],
                         blockVersion=second['blockVersion'])
        self.assertEqual(self.a.read_text(), 'first\ncontext\nlast agent')
        self.assertEqual(self.b.read_text(), 'old b')
        self.run_control('turn-undo', **turn, status='reviewed')
        self.assertEqual(self.a.read_text(), 'first agent\nextra\ncontext\nlast agent')
        self.assertEqual(self.b.read_text(), 'agent b')

    def test_review_merge_requires_fresh_confirmation_and_undo_preserves_later_edits(self):
        data = dict(session='session', message='merge', status='review', compare=True)
        self.a.write_text('first\ncontext\nlast')
        self.run_control('turn-begin', **data)
        self.a.write_text('agent\ncontext\nlast')
        self.b.write_text('agent b')
        self.run_control('turn-finish', **data)
        self.a.write_text('agent\ncontext\nlocal')
        data['picks'] = [[False], [False]]
        preview = self.run_control('turn-apply', **data)
        self.assertEqual(preview['conflicts'][0]['merged'], 'first\ncontext\nlocal')
        self.assertEqual(self.b.read_text(), 'agent b')
        self.a.write_text('agent\ncontext\nnewer')
        with self.assertRaises(ProjectConflict):
            self.run_control('turn-apply', revisions=preview['revisions'], **data)
        self.assertEqual(self.b.read_text(), 'agent b')
        preview = self.run_control('turn-apply', **data)
        self.run_control('turn-apply', revisions=preview['revisions'], **data)
        self.assertEqual(self.a.read_text(), 'first\ncontext\nnewer')
        self.assertEqual(self.b.read_text(), 'old b')
        data['status'] = 'reviewed'
        preview = self.run_control('turn-undo', **data)
        result = self.run_control('turn-undo', revisions=preview['revisions'], **data)
        self.assertEqual(result['status'], 'review')
        self.assertEqual(self.a.read_text(), 'agent\ncontext\nnewer')
        self.assertEqual(self.b.read_text(), 'agent b')
        with self.assertRaises(ProjectConflict):
            self.run_control('turn-undo', **data)

    def test_review_blocks_conflicting_hunks_even_with_confirmation(self):
        data = dict(session='session', message='conflict', status='review', compare=True)
        self.run_control('turn-begin', **data)
        self.a.write_text('agent')
        self.b.write_text('agent b')
        self.run_control('turn-finish', **data)
        self.a.write_text('local')
        preview = self.run_control('turn-restore', **data)
        self.assertTrue(preview['conflicts'][0]['blocked'])
        result = self.run_control('turn-restore', revisions=preview['revisions'], **data)
        self.assertTrue(result['conflicts'][0]['blocked'])
        self.assertEqual(self.a.read_text(), 'local')
        self.assertEqual(self.b.read_text(), 'agent b')

    def test_shared_writer_confirmation_and_syntax_result(self):
        data = dict(session='other', message='two', guardShared=True)
        self.run_control('turn-begin', session='first', message='one')
        token = self.run_control('turn-begin', **data)['shared']
        self.assertIsNone(self.run_control('turn-list', **data)['pending'])
        self.run_control('turn-begin', session='first', message='replacement')
        new = self.run_control('turn-begin', confirmedWriters=token, **data)['shared']
        self.assertNotEqual(new, token)
        self.run_control('turn-begin', confirmedWriters=new, **data)
        self.a.write_text('x =')
        self.run_control('turn-finish', **data)
        syntax = self.run_control('turn-list', **data)['turns'][0]['syntax']
        self.assertEqual(syntax['path'], self.a.name)
        self.assertEqual(syntax['line'], 1)

    def test_shared_checkout_does_not_attribute_one_edit_to_two_writers(self):
        sessions = ['chat-a', 'chat-b']
        for chat in sessions:
            self.run_control('turn-begin', session=chat, message='turn')
        with patch('workspace_server.turn_reviews.read_at', side_effect=AssertionError):
            self.assertEqual(self.run_control('turn-overlaps', sessions=sessions),
                             dict(files=[], pending=True, incomplete=False))
        self.a.write_text('one change')
        self.assertEqual(self.run_control('turn-overlaps', sessions=sessions)['files'], [])
        for chat in sessions:
            self.run_control('turn-finish', session=chat, message='turn')
        self.assertEqual(self.run_control('turn-overlaps', sessions=sessions)['files'], [])

    def test_concurrent_turn_limit_keeps_the_oldest_live_checkpoint(self):
        for i in range(8):
            self.run_control('turn-begin', session=str(i), message='edit')
        self.a.write_text('modified')
        self.run_control('turn-begin', session='0', message='edit')
        with self.assertRaisesRegex(ProjectConflict, '8 edits'):
            self.run_control('worktree-create')
        with self.assertRaisesRegex(ProjectConflict, '8 edits'):
            self.run_control('turn-begin', session='8', message='edit')
        self.run_control('turn-finish', session='0', message='edit')
        old = self.run_control('turn-show', session='0', message='edit')
        self.assertEqual(old['changes'][0]['before'], 'old')
        self.run_control('turn-begin', session='8', message='edit')

    def test_automatic_worktree_and_failed_multi_file_merge(self):
        from workspace_server import worktrees
        self.assertIsNone(self.run_control('worktree-create', automatic=True)['cwd'])
        self.git('init', '-q')
        with self.assertRaisesRegex(ValueError, 'commit'):
            self.run_control('worktree-create', automatic=True)
        self.git('add', '--', self.a.name, self.b.name)
        self.git('-c', 'user.email=test@example.invalid', '-c', 'user.name=Test',
                 '-c', 'commit.gpgsign=false', 'commit', '-qm', 'base')
        checkout = self.run_control('worktree-create', automatic=True)
        root = Path(checkout['cwd'])
        item = dict(cwd=str(root), backendId='dsh', sessionId='automatic', availability='available')
        self.assertTrue(worktrees.allowed(self.control, item, bind=True))
        turn = dict(session=worktrees.key(item), message='edit')
        self.run_control('turn-begin', **turn)
        (root/self.a.name).write_text('first')
        (root/self.b.name).write_text('second')
        self.run_control('turn-finish', **turn)
        write = self.projects.write
        def fail_second(identity, path, *args):
            if path == self.b.name:
                raise OSError('disk full')
            return write(identity, path, *args)
        with patch.object(self.projects, 'write', fail_second), self.assertRaisesRegex(OSError, 'disk full'):
            self.run_control('turn-apply', status='review', picks=[[True], [True]], **turn)
        self.assertEqual((self.a.read_text(), self.b.read_text()), ('old', 'old b'))
        self.assertEqual(self.run_control('turn-show', **turn)['status'], 'review')
        self.run_control('turn-apply', status='review', picks=[[True], [True]], **turn)
        with self.assertRaises(ProjectConflict):
            worktrees.release(self.control, self.id, dict(item, automatic=True), [item])
        self.assertEqual((root/self.a.name).read_text(), 'first')

    def test_isolated_chats_merge_and_reverse_only_their_changes(self):
        from workspace_server import worktrees
        self.git('init', '-q')
        self.git('add', '--', self.a.name, self.b.name)
        self.git('-c', 'user.email=test@example.invalid', '-c', 'user.name=Test',
                 '-c', 'commit.gpgsign=false', 'commit', '-qm', 'base')
        self.a.write_text('user')
        chats = []
        for name in ('one', 'two'):
            checkout = self.run_control('worktree-create')
            root = Path(checkout['cwd'])
            self.assertEqual((root / self.a.name).read_text(), 'old')
            item = dict(cwd=str(root), backendId='dsh', sessionId=name)
            self.assertTrue(worktrees.allowed(self.control, item, bind=True))
            self.assertFalse(worktrees.allowed(self.control, dict(item, sessionId='foreign')))
            data = dict(session=worktrees.key(item), message='edit')
            self.run_control('turn-begin', **data)
            (root / self.a.name).write_text(name)
            if chats:
                sessions = [chats[0]['session'], data['session']]
                def overlaps():
                    return self.run_control('turn-overlaps', sessions=sessions)
                expected = [dict(path=self.a.name, sessions=sorted(sessions))]
                self.assertEqual(overlaps(), dict(files=expected, pending=True, incomplete=False))
                with patch('workspace_server.turn_reviews.read_at', side_effect=OSError):
                    self.assertEqual(overlaps(), dict(files=[], pending=True, incomplete=True))
                (root / self.a.name).write_text('old')
                (root / 'nested').mkdir()
                (root / 'nested' / self.a.name).write_text('different file')
                self.assertEqual(overlaps()['files'], [])
                (root / 'nested' / self.a.name).unlink()
                (root / self.a.name).unlink()
                self.assertEqual(overlaps()['files'], expected)
                (root / self.a.name).write_text(name)
            self.run_control('turn-finish', **data)
            review = self.run_control('turn-show', **data)
            self.assertEqual(review['changes'][0]['after'], name)
            self.assertEqual(review['origin']['head'], checkout['head'])
            chats.append(dict(data, compare=True, status='review', picks=[[True]]))
        self.assertEqual(self.a.read_text(), 'user')
        with patch('workspace_server.turn_reviews.capture', side_effect=AssertionError):
            self.assertEqual(overlaps(), dict(files=expected, pending=False, incomplete=False))
        preview = self.run_control('turn-apply', **chats[0])
        self.assertTrue(preview['conflicts'][0]['blocked'])
        self.assertEqual(preview['conflicts'][0]['selected'], 'one')
        self.a.write_text('later')
        with self.assertRaises(ProjectConflict):
            self.run_control('turn-apply', **chats[0], revisions=preview['revisions'],
                             resolutions={self.a.name:'selected'})
        preview = self.run_control('turn-apply', **chats[0])
        self.run_control('turn-apply', **chats[0], revisions=preview['revisions'],
                         resolutions={self.a.name:'selected'})
        self.assertEqual(self.a.read_text(), 'one')
        self.assertEqual(overlaps()['files'], [])
        preview = self.run_control('turn-apply', **chats[1])
        self.run_control('turn-apply', **chats[1], revisions=preview['revisions'],
                         resolutions={self.a.name:'disk'})
        self.assertEqual(self.a.read_text(), 'one')
        self.run_control('turn-undo', **dict(chats[0], status='reviewed'))
        self.assertEqual(self.a.read_text(), 'later')
        self.assertEqual(self.git('diff', '--cached'), '')

    def test_merged_worktree_release_requires_confirmed_identical_copies(self):
        from workspace_server import worktrees
        self.git('init', '-q')
        self.git('add', '--', self.a.name)
        self.git('-c', 'user.email=test@example.invalid', '-c', 'user.name=Test',
                 '-c', 'commit.gpgsign=false', 'commit', '-qm', 'base')
        checkout = self.run_control('worktree-create', automatic=True)
        item = dict(cwd=checkout['cwd'], backendId='dsh', sessionId='review', availability='available')
        self.assertTrue(worktrees.allowed(self.control, item, bind=True))
        data = dict(session=worktrees.key(item), message='edit')
        self.run_control('turn-begin', **data)
        duplicate = Path(item['cwd']) / self.a.name
        duplicate.write_text('x = 2')
        self.run_control('turn-finish', **data)
        self.run_control('turn-begin', session='main', message='busy')
        with self.assertRaisesRegex(ProjectConflict, 'main project'):
            self.run_control('turn-apply', status='review', picks=[[True]], **data)
        self.run_control('turn-finish', session='main', message='busy')
        self.run_control('turn-apply', status='review', picks=[[True]], **data)
        def release(preview=False, **extra):
            return worktrees.release(self.control, self.id, dict(item, **extra), [item], preview=preview)
        with self.assertRaises(ProjectConflict):
            release(preview=True, automatic=True)
        check = release(preview=True)
        self.assertEqual(check['merged'], [self.a.name])
        with self.assertRaises(ProjectConflict):
            release()
        duplicate.write_text('x = 3')
        with self.assertRaises(ProjectConflict):
            release(confirmedMerge=check['token'])
        self.assertEqual(duplicate.read_text(), 'x = 3')
        duplicate.write_text('x = 2')
        release(confirmedMerge=check['token'])
        self.assertFalse(duplicate.parent.exists())
        self.assertEqual(self.a.read_text(), 'x = 2')
        worktrees.restore(self.control, item)
        self.assertEqual(duplicate.read_text(), 'old')

    def test_worktree_disjoint_merge_preserves_local_changes_and_later_edits(self):
        from workspace_server import worktrees
        self.git('init', '-q')
        self.a.write_text('first\ncontext\nlast')
        self.git('add', '--', self.a.name)
        self.git('-c', 'user.email=test@example.invalid', '-c', 'user.name=Test',
                 '-c', 'commit.gpgsign=false', 'commit', '-qm', 'base')
        checkout = self.run_control('worktree-create')
        item = dict(cwd=checkout['cwd'], backendId='dsh', sessionId='a')
        self.assertTrue(worktrees.allowed(self.control, item, bind=True))
        data = dict(session=worktrees.key(item), message='turn', compare=True, status='review', picks=[[True]])
        self.run_control('turn-begin', **data)
        def overview():
            return self.run_control('turn-overview', sessions=['unknown', data['session']])['summaries']
        self.assertEqual(overview(), [dict(session=data['session'], message='turn', status='pending')])
        root = Path(checkout['cwd'])
        (root / self.a.name).write_text('agent\ncontext\nlast')
        self.a.write_text('first\ncontext\nlocal')
        self.run_control('turn-finish', **data)
        preview = self.run_control('turn-apply', **data)
        expected = 'agent\ncontext\nlocal'
        self.assertEqual(preview['conflicts'][0]['merged'], expected)
        self.run_control('turn-apply', revisions=preview['revisions'], **data)
        self.assertEqual(self.a.read_text(), expected)
        self.assertEqual(overview(), [dict(session=data['session'], message='turn', status='merged',
                                           worktree=root.name[:8], paths=[self.a.name])])
        self.a.write_text(expected+'\nlater')
        data['status'] = 'reviewed'
        preview = self.run_control('turn-undo', **data)
        self.run_control('turn-undo', revisions=preview['revisions'], **data)
        self.assertEqual(self.a.read_text(), 'first\ncontext\nlocal\nlater')
        self.assertNotIn('original', self.run_control('turn-show', **data))
        self.assertEqual(overview()[0]['status'], 'review')
        root.rename(root.with_name('moved'))
        root.symlink_to(self.root, target_is_directory=True)
        self.assertFalse(worktrees.allowed(self.control, item))
        with self.assertRaises(ProjectConflict):
            self.run_control('turn-begin', session=data['session'], message='next')

    def test_archived_checkout_requires_clean_released_identity_and_restores_head(self):
        from workspace_server import worktrees
        self.git('init', '-q')
        self.a.write_text('original')
        (self.root / '.gitignore').write_text('ignored\n')
        self.git('add', '--', self.a.name, '.gitignore')
        def commit(title):
            self.git('-c', 'user.email=test@example.invalid', '-c', 'user.name=Test',
                     '-c', 'commit.gpgsign=false', 'commit', '-qm', title)
        commit('base')
        checkout = self.run_control('worktree-create')
        root = Path(checkout['cwd'])
        item = dict(cwd=str(root), backendId='dsh', sessionId='archive', availability='available')
        self.assertTrue(worktrees.allowed(self.control, item, bind=True))
        with self.assertRaisesRegex(ProjectConflict, 'explicit release'):
            worktrees.release(self.control, self.id, dict(item, automatic=True), [item])
        def release():
            worktrees.release(self.control, self.id, item, [item])
        with self.assertRaises(ProjectConflict):
            worktrees.release(self.control, self.id, item, [dict(item, availability='active')])
        for filename in ('ignored', 'untracked', self.a.name):
            path = root / filename
            path.write_text('do not lose')
            with self.assertRaises(ProjectConflict):
                release()
            self.assertEqual(path.read_text(), 'do not lose')
            if filename == self.a.name:
                path.write_text('original')
            else:
                path.unlink()
        data = dict(session=worktrees.key(item), message='test')
        self.run_control('turn-begin', **data)
        with self.assertRaises(ProjectConflict):
            release()
        self.run_control('turn-finish', **data)
        release()
        self.assertFalse(root.exists())
        self.assertTrue(worktrees.allowed(self.control, item, catalog=True))
        self.assertFalse(worktrees.allowed(self.control, item))
        self.a.write_text('new head')
        self.git('add', '--', self.a.name)
        commit('later')
        worktrees.restore(self.control, dict(item, sessionId='other'))
        self.assertFalse(root.exists())
        worktrees.restore(self.control, item)
        self.assertEqual((root / self.a.name).read_text(), 'original')
        self.assertTrue(worktrees.allowed(self.control, item))
