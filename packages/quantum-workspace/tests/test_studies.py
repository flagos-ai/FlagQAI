import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'local'))
from workspace_server.config import WorkspaceSettings
from workspace_server.studies import Studies


class StudyStoreTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.settings = WorkspaceSettings(web_root=root, database_path=root/'jobs.sqlite3')
        self.store = Studies(self.settings)

    def test_organize_preserves_lineage_and_restore(self):
        root = '1'*32
        child = '2'*32
        for key in (root, child):
            study = dict(goal='original',group=key[:8],trials=[])
            if key == child:
                study['replay'] = dict(source=root)
            self.store.save(dict(id=key,status='completed',label='ok',study=study))
        self.store.organize(root,dict(action='rename',title='My baseline'))
        self.store.organize(root,dict(action='favorite'))
        self.store.organize(root,dict(action='archive'))
        self.assertEqual([r['id'] for r in self.store.read()],[child])
        self.store.organize(root,dict(action='trash'))
        restored = Studies(self.settings)
        self.assertTrue(restored.library()[1]['trashed'])
        restored.organize(root,dict(action='restore'))
        restored.organize(root,dict(action='unarchive'))
        branch,base = restored.read()
        self.assertEqual(branch['parent'],root)
        self.assertTrue(base['favorite'])
        self.assertEqual(base['title'],'My baseline')
        self.assertEqual(restored.read(root)['study']['goal'],'original')
        for action in ('trash','archive'):
            self.store.save(dict(id='live',status='running',study=study))
            with self.assertRaises(ValueError):
                self.store.organize('live',dict(action=action))
        with self.assertRaises(ValueError):
            restored.organize(root, dict(action='rename', title=' '))

    def test_service_restart_preserves_checkpoint_without_autorun(self):
        for status in ('running', 'pausing', 'cancelling', 'completed', 'queued'):
            self.store.save(dict(id=status, label='test', status=status,
                                 study=dict(group='12345678',goal='goal',trials=[dict(id='original')])))
        restored = Studies(self.settings)
        self.assertFalse(restored.workers)
        self.assertFalse(restored.pending)
        self.assertEqual(len(restored.read()),5)
        for key in ('running','pausing','queued'):
            task = restored.read(key)
            self.assertEqual(task['status'],'paused')
            self.assertEqual(task['study']['trials'][0]['id'],'original')
        self.assertEqual(restored.read('cancelling')['status'],'cancelled')
        self.assertEqual(restored.read('completed')['status'],'completed')
        self.assertEqual(restored.change(0,{},'running','cancel')['status'],'cancelled')
        with self.assertRaises(ValueError):
            restored.change(0,{},'running','resume')

    def test_reject_out_of_bounds(self):
        data = dict(session='test',native='test',backend='dsh',goal='goal',prompt='prompt',
                    limits=dict(rounds=1,tokens=2000,minutes=1))
        for key,value in [('rounds',11),('minutes',False),('tokens',-20)]:
            with self.assertRaisesRegex(ValueError,'limits'):
                self.store.change(0,dict(data,limits={**data['limits'],key:value}))
    def test_cancel_worker_during_agent_wait(self):
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        import json
        from threading import Event, Thread
        import time
        waiting = Event()
        done = Event()
        cwd = self.store.cwd

        class Agent(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path.endswith('/events'):
                    waiting.set()
                    done.wait(5)
                    return
                self.send_response(200)
                self.send_header('Content-Type','application/json')
                self.end_headers()
                self.wfile.write(json.dumps(dict(session=dict(id='test',sessionId='test',
                    backendId='dsh',cwd=cwd))).encode())

            def do_POST(self):
                self.send_response(200 if self.path.endswith('/cancel') else 202)
                self.send_header('Content-Type','application/json')
                self.end_headers()
                self.wfile.write(b'{"receipt":{"accepted":true}}')
                if self.path.endswith('/cancel'):
                    done.set()

        with ThreadingHTTPServer(('127.0.0.1',0),Agent) as server:
            Thread(target=server.serve_forever,daemon=True).start()
            try:
                task=self.store.change(server.server_port,dict(session='test',native='test',backend='dsh',
                    goal='goal',prompt='prompt',limits=dict(rounds=1,tokens=2000,minutes=1)))
                self.assertTrue(waiting.wait(5))
                self.store.change(server.server_port,{},task['id'],'cancel')
                self.assertTrue(done.wait(5))
                for _ in range(100):
                    if self.store.read(task['id'])['status']=='cancelled':
                        break
                    time.sleep(.02)
                self.assertEqual(self.store.read(task['id'])['status'],'cancelled')
            finally:
                done.set()
                server.shutdown()

    def test_queue_fairness_and_controls(self):
        from unittest.mock import patch
        from workspace_server import studies
        import time
        import json
        # A real child for each study, with no remote agent calls.
        worker = self.settings.web_root / 'worker.mjs'
        worker.write_text("""
import {createInterface} from 'node:readline';
let started=false;
createInterface({input:process.stdin}).on('line',line=>{
  if(!started){started=true;return}
  console.log(JSON.stringify({elapsed:150,status:line==='pause'?'paused':'cancelled'}));
  process.exit(0)
});
""")
        def launch(name, rounds=3):
            return self.store.change(0,dict(native=name,session=name,backend='dsh',
                prompt=name,goal=name,limits=dict(rounds=rounds,tokens=2000,minutes=1)))['id']
        def wait_for(key, status):
            for _ in range(300):
                if self.store.read(key)['status']==status:
                    return
                time.sleep(.01)
            self.fail((key,status,self.store.read(key)['status']))
        def action(key, op):
            self.store.change(0,{},key,op)
        with patch.object(studies,'WORKER',worker):
            try:
                a=launch('a')
                b=launch('a',6)
                c=launch('c')
                d=launch('d')
                e=launch('e')
                self.assertEqual(set(self.store.workers),{a,c})
                self.assertEqual(list(self.store.pending),[b,d,e])
                self.assertEqual(self.store.read(b)['elapsed'],0)
                with self.assertRaises(ValueError):
                    self.store.organize(b,dict(action='trash'))
                action(e,'cancel')
                action(b,'pause')
                action(b,'resume')
                self.assertEqual(list(self.store.pending),[d,b])
                action(c,'pause')
                wait_for(d,'running')
                self.assertEqual(self.store.read(c)['status'],'paused')
                action(d,'cancel')
                wait_for(d,'cancelled')
                self.assertEqual(self.store.read(b)['status'],'queued')
                action(a,'cancel')
                wait_for(b,'running')
                self.assertEqual(self.store.read(b)['study']['limits']['rounds'],6)
                action(c,'resume')
                self.assertEqual(self.store.read(c)['elapsed'],150)
                self.assertEqual(self.store.read(e)['status'],'cancelled')
            finally:
                for key in list(self.store.pending)+list(self.store.workers):
                    if self.store.read(key)['status'] in ('running','queued','pausing'):
                        action(key,'cancel')
                for _ in range(300):
                    if not self.store.workers:
                        break
                    time.sleep(.01)
