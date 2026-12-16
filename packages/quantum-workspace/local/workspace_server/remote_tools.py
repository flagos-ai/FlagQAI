"""Read-only Python intelligence, host statistics and explicit Git actions.

Bundled with remote_file_worker by RemoteFiles.exchange.
"""
import json
import os
import re
import shutil
import subprocess


def metrics():
    stats = {'disk': list(shutil.disk_usage('.'))[:2], 'gpus': [], 'services': []}
    try:
        import psutil
        mem = psutil.virtual_memory()
        stats.update(cpu=psutil.cpu_percent(interval=.12), memory=[mem.total, mem.total-mem.available])
        for proc in psutil.process_iter(['name', 'username']):
            try:
                if proc.username() != psutil.Process().username():
                    continue
                name = next((label for label in ('jupyter','tensorboard','gradio')
                             if any(label in os.path.basename(arg).lower() for arg in proc.cmdline()[:3])), None)
                if name:
                    for conn in proc.connections(kind='tcp'):
                        if conn.status == 'LISTEN' and conn.laddr.ip in ('127.0.0.1','0.0.0.0','::'):
                            stats['services'].append(dict(name=name, port=conn.laddr.port))
            except (psutil.Error, OSError):
                pass
    except (ImportError, OSError):
        stats['limited'] = True
    try:
        output = subprocess.check_output(['nvidia-smi', '--query-gpu=name,utilization.gpu,memory.used,memory.total',
            '--format=csv,noheader,nounits'], stderr=subprocess.DEVNULL, timeout=3).decode()
        for line in output.splitlines()[:32]:
            name, load, used, total = line.rsplit(',',3)
            stats['gpus'].append(dict(name=name, load=float(load),used=int(used),total=int(total)))
    except (ValueError, OSError, subprocess.SubprocessError):
        pass
    return stats


def intelligence(request):
    src, path = request['source'], request['path']
    method = request['method']
    line, column = request['line'], request['column']
    if method == 'diagnostics':
        try:
            compile(src, path, 'exec')
        except SyntaxError as exc:
            return dict(message=exc.msg, line=exc.lineno or 1, column=exc.offset or 1)
        return {}
    try:
        import jedi
    except ImportError:
        return {'error':'Install Jedi in the remote Python environment for code intelligence.'}
    script = jedi.Script(code=src, path=os.path.abspath(path),
                         project=jedi.Project(os.getcwd(), load_unsafe_extensions=False))
    if method == 'complete':
        return {'items':[dict(name=x.name, detail=x.description[:180]) for x in script.complete(line,column)[:80]]}
    if method == 'hover':
        for item in script.infer(line,column):
            return {'text':(item.description+'\n'+item.docstring())[:1800]}
    if method == 'definition':
        for item in script.goto(line,column,follow_imports=True):
            if item.module_path and item.line:
                target = os.path.relpath(os.path.realpath(str(item.module_path)))
                if not target.startswith('../'):
                    return dict(path=target,line=item.line,column=item.column+1)
    return {}


def git_tool(req):
    env = dict(os.environ, GIT_TERMINAL_PROMPT='0', GIT_LITERAL_PATHSPECS='1',
               GIT_OPTIONAL_LOCKS='0', GIT_PAGER='cat', LC_ALL='C')
    def git(*args, allow=False):
        import tempfile
        with tempfile.TemporaryFile() as output:
            try:
                result = subprocess.run(['git','-c','color.ui=false',*args], env=env, stdin=subprocess.DEVNULL,
                    stdout=output,stderr=subprocess.PIPE,timeout=18)
            except subprocess.TimeoutExpired:
                raise ValueError('Git timed out. Check repository state before retrying.')
            if result.returncode and not allow:
                raise ValueError(result.stderr[-1600:].decode(errors='replace') or 'Git operation failed.')
            output.seek(0)
            return output.read(262144).decode(errors='replace')
    if git('rev-parse','--show-prefix').strip():
        raise ValueError('Open the repository root to manage Git changes.')
    method = req['method']
    path = req.get('path','')
    if method in ('stage','unstage','diff'):
        if not path or any(p in ('','.','..','.git') for p in path.split('/')):
            raise ValueError('Select a file in this repository.')
        if method=='diff':
            options=['--cached'] if req.get('staged') else []
            return {'diff':git('diff','--no-ext-diff','--no-textconv',*options,'--',path)}
        if method=='stage':
            git('add','--',path)
        elif git('rev-parse','--verify','HEAD',allow=True):
            git('reset','-q','HEAD','--',path)
        else:
            git('rm','--cached','--',path)
    elif method=='commit':
        if not req.get('message','').strip():
            raise ValueError('Enter a commit message.')
        git('commit','-m',req['message'])
    elif method in ('switch','branch'):
        branch=req.get('branch','')
        if not branch or branch.startswith('-'):
            raise ValueError('Enter a branch name.')
        git('check-ref-format','--branch',branch)
        git('switch',*(['-c'] if method=='branch' else []),branch)
    elif method=='pull':
        git('pull','--ff-only')
    elif method=='push':
        # Ignore push.default and remote.*.push refspecs for this single-branch action.
        branch = git('branch', '--show-current').strip()
        if not branch:
            raise ValueError('Switch to a branch before pushing.')
        remote = git('config', '--get', 'branch.' + branch + '.remote', allow=True).strip()
        target = git('config', '--get', 'branch.' + branch + '.merge', allow=True).strip()
        if not remote or remote.startswith('-') or target != 'refs/heads/' + branch:
            raise ValueError('Configure a same-name upstream branch before pushing.')
        git('push', '--no-follow-tags', '--', remote, 'HEAD:' + target)
    elif method!='status':
        raise ValueError('Unsupported Git action.')
    output=git('status','--porcelain=v1','-z','--no-renames','-uall')
    items=[dict(status=x[:2],path=x[3:]) for x in output.split('\0')[:-1] if len(x)>3]
    return dict(branch=git('branch','--show-current').strip(), branches=git('branch','--format=%(refname:short)').splitlines(),
                changes=items[:300],partial=len(items)>300 or len(output)>=262144)
