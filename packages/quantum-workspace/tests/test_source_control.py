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
