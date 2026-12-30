"""Same-origin loopback HTTP adapter. No provider calls belong in this layer."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from http.client import HTTPConnection, HTTPException
from pathlib import Path
import re
import socket
from urllib.parse import unquote, urlsplit, parse_qs

from quantum_workspace_protocol import LIMITS
from .runtime import diagnostics
from . import local_setup
from .service import QuantumWorkspaceService, QueueFullError
from .compute_environments import ComputeEnvironments
from .remote_files import RemoteFiles
from .model_bridge import provider_latency
from threading import BoundedSemaphore, Lock
from .remote_terminal import RemoteTerminals
from .execution_profiles import ExecutionProfiles
from flagquantum_adapter.local_cpu import LocalCPUAdapter
from flagquantum_adapter.ssh_cpu import SSHCPUAdapter
from .editor_files import create_model, read_model
from .history_preferences import history_trash
from .bridge import WorkspaceBridge, BridgeConflict
from .python_runs import PythonRuns
from .studies import Studies
from .reviews import Reviews
from .source_control import SourceControl
from . import worktrees
from .project_usage import ProjectUsage
from .project_tasks import ProjectTasks
from .experiments import ExperimentImports, MAX_UPLOAD_BYTES
from .research_packages import ResearchPackages, MAX_PACKAGE
from .invsqrt_evidence import read_export
from .research_runs import list_research_runs, read_research_run
from .research_baseline import update_baseline
from .research_candidates import propose_candidate
from .research_execution import decide_candidate
from .reproduction import Reproductions
from .notebooks import create_notebook_project, notebook_bundle
from .notebook_environment import check_environment
from .projects import DOCUMENT_LIMIT, ProjectConflict
from .github_identity import GitHub, Refused
from .quafu_execution import QuafuExecution, QuafuError
from .notebook_sessions import NotebookSessions
from flagqai_store import CredentialStore, Conflict as CredentialConflict


def create_server(settings, service):
    credentials = CredentialStore(settings.database_path)
    probes = BoundedSemaphore(2)
    checkout_lock = Lock()
    environments = None
    if isinstance(service, QuantumWorkspaceService) and isinstance(service.adapter, (LocalCPUAdapter, SSHCPUAdapter)):
        environments = ComputeEnvironments(settings)
        service.environments = environments
        service.execution_profiles = ExecutionProfiles(environments)
    remote_files = RemoteFiles(environments) if environments else None
    terminals = RemoteTerminals(remote_files)
    experiments = ExperimentImports(settings, runtime_settings=environments.snapshot if environments else None)
    python_runs = PythonRuns(settings, service, experiments)
    quafu = QuafuExecution(credentials, settings.database_path)
    github = GitHub(python_runs.projects, credentials)
    studies = Studies(settings)
    reviews = Reviews(settings, python_runs.projects)
    control = SourceControl(reviews)
    tasks = ProjectTasks(control, python_runs)
    usage = ProjectUsage(control.path, settings)
    notebooks = NotebookSessions(settings, python_runs)
    research_packages = ResearchPackages(settings, experiments, python_runs)
    reproductions = Reproductions(settings, research_packages, python_runs, experiments, environments)
    bridge = WorkspaceBridge(settings, service, python_runs, research_packages)
    class WorkspaceHandler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(settings.web_root), **kwargs)

        def end_headers(self):
            self.send_header('Cache-Control', 'no-store')
            super().end_headers()

        def allowed(self):
            port = self.server.server_port
            hosts = (f'127.0.0.1:{port}', f'localhost:{port}')
            origins = (None, f'http://127.0.0.1:{port}', f'http://localhost:{port}')
            return self.headers.get('Host') in hosts and self.headers.get('Origin') in origins

        def reply(self, body, status=200):
            payload = json.dumps(body).encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def agent_proxy(self, method):
            # Fixed loopback destination and an explicit protocol subset. Native
            # Harness owns credentials; no arbitrary URL forwarding or Python execution.
            general = {'GET': {'/v1/health', '/v1/backends', '/v1/sessions', '/v1/sessions?tasks=1', '/v1/providers'},
                       'POST': {'/v1/sessions', '/v1/providers', '/v1/providers/discover'}}
            scoped_provider = re.fullmatch(r'/v1/backends/(codex|claude)/providers(?:/discover)?', self.path)
            valid_provider = scoped_provider and (method == 'POST' or method == 'GET' and not self.path.endswith('/discover'))
            catalog_match = re.fullmatch(r'/v1/catalog/([a-zA-Z0-9._:%-]+)/([a-zA-Z0-9._:%-]+)/rename', self.path)
            match = re.fullmatch(r'/v1/sessions/([a-zA-Z0-9-]+)(?:/(events|activity|inventory|controls|plan|flagquantum-evidence|science-telemetry|messages(?:/[a-zA-Z0-9._~!$&\x27()*+,;=:@%+-]{1,4608})?|cancel|fork|compact|compaction-policy|models|model|subagents(?:/[a-zA-Z0-9._:%-]+/(?:history(?:\?before=[0-9]{1,16})?|control))?|permissions/[a-zA-Z0-9._:%-]+|questions/[a-zA-Z0-9._:%-]+(?:/cancel)?))?', self.path)
            suffix = match.group(2) if match else None
            valid_session = match and ((method == 'GET' and (suffix in (None, 'events', 'activity', 'inventory', 'controls', 'models', 'compaction-policy', 'subagents', 'flagquantum-evidence', 'science-telemetry') or (suffix and suffix.startswith(('subagents/', 'messages/')) and not suffix.endswith('/control')))) or
                (method == 'POST' and suffix and (suffix in ('messages', 'inventory', 'cancel', 'fork', 'model', 'compact', 'compaction-policy', 'controls', 'plan') or suffix.startswith(('permissions/', 'questions/')) or (suffix.startswith('subagents/') and suffix.endswith('/control')))) or
                (method == 'DELETE' and suffix is None))
            if self.path not in general.get(method, set()) and not valid_session and not valid_provider and not (method == 'POST' and catalog_match):
                return self.reply({'error': {'code': 'route_not_found', 'message': 'Agent route is not exposed by this workspace.'}}, 404)
            cwd = str(Path(settings.agent_cwd or settings.web_root.parent).resolve())
            body = None
            data = {}
            if method == 'POST':
                if self.headers.get('Content-Type', '').split(';')[0] != 'application/json':
                    return self.reply({'error': {'code': 'invalid_content_type', 'message': 'Use application/json.'}}, 415)
                try:
                    length = int(self.headers.get('Content-Length', '0'))
                    if not 0 < length <= 1024 * 1024:
                        raise ValueError('Agent request must be between 1 byte and 1 MiB.')
                    body = self.rfile.read(length)
                    data = json.loads(body)
                    if not isinstance(data, dict):
                        raise ValueError('Use a JSON object.')
                    if self.path == '/v1/sessions' and data.get('cwd') != cwd:
                        if isinstance(data.get('cwd'), str) and data.get('sessionId'):
                            try:
                                worktrees.restore(control, data)
                            except (ProjectConflict, OSError) as error:
                                raise ValueError('Could not restore the Git worktree.') from error
                        if not worktrees.allowed(control, data):
                            raise ValueError('Agent sessions must use this workspace directory.')
                except (ValueError, TypeError) as error:
                    return self.reply({'error': {'code': 'invalid_request', 'message': str(error)}}, 400)
            external = (valid_provider or (match and match.group(1).startswith('ext-')) or
                        (method == 'POST' and self.path == '/v1/sessions' and data.get('backendId') in ('codex', 'claude')) or
                        (catalog_match and catalog_match.group(1) in ('codex', 'claude')))
            upstream_port = settings.external_agent_port if external else settings.harness_port
            if upstream_port is None:
                return self.reply({'error': {'code': 'backend_unavailable', 'message': 'The external Agent service is unavailable.'}}, 503)
            connection = HTTPConnection('127.0.0.1', upstream_port, timeout=300 if suffix == 'compact' else 40 if suffix == 'events' else 15)
            try:
                if catalog_match:
                    connection.request('GET', '/v1/sessions')
                    check = connection.getresponse()
                    payload = json.loads(check.read(2 * 1024 * 1024))
                    if check.status != 200: return self.reply(payload, check.status)
                    item = next((item for item in payload.get('sessions', []) if item.get('backendId') == unquote(catalog_match.group(1)) and item.get('sessionId') == unquote(catalog_match.group(2)) and (item.get('cwd') == cwd or worktrees.allowed(control, item))), None)
                    if not item: return self.reply({'error': {'code': 'workspace_mismatch', 'message': 'Session not found in this workspace.'}}, 403)
                if match:
                    connection.request('GET', '/v1/sessions/' + match.group(1))
                    check = connection.getresponse()
                    raw = check.read()
                    if check.status != 200:
                        return self.reply(json.loads(raw), check.status)
                    bound = json.loads(raw).get('session', {})
                    if bound.get('cwd') != cwd and not worktrees.allowed(control, bound):
                        return self.reply({'error': {'code': 'workspace_mismatch', 'message': 'This session belongs to another workspace.'}}, 403)
                    if bound.get('cwd') != cwd and method == 'POST' and suffix in ('fork', 'model'):
                        return self.reply({'error': {'code': 'isolated_session', 'message': 'Start a new worktree for a different session.'}}, 409)
                if method == 'POST' and suffix == 'messages' and settings.agent_sdk_preflight:
                    failure = python_runs.check_agent_runtime()
                    if failure:
                        return self.reply({'error': {'code': 'sdk_preflight_failed',
                                                     'message': failure}}, 422)
                project = self.headers.get('X-FlagQAI-Project') if method == 'POST' and suffix == 'messages' else None
                if project:
                    try:
                        control.projects.get(project)
                        if bound.get('cwd') != cwd and worktrees.locations(control).get(bound['cwd']) != project:
                            raise ProjectConflict('Worktree belongs to a different project.')
                        if usage.active(match.group(1)):
                            usage.poll(match.group(1))
                        usage.admit(project, bound, data.get('clientMessageId'), data.get('placement') == 'steer')
                    except (ValueError, KeyError, FileNotFoundError) as error:
                        return self.reply({'receipt': {'accepted': False, 'reason': str(error)}}, 202)
                headers = {'Content-Type': 'application/json'}
                cursor = self.headers.get('Last-Event-ID')
                if cursor is not None:
                    if not cursor.isdigit() or len(cursor) > 16:
                        return self.reply({'error': {'code': 'invalid_cursor', 'message': 'Invalid event cursor.'}}, 400)
                    headers['Last-Event-ID'] = cursor
                connection.request(method, self.path, body=body, headers=headers)
                upstream = connection.getresponse()
                if suffix == 'events' and upstream.status == 200:
                    if not upstream.getheader('Content-Type', '').startswith('text/event-stream'):
                        raise ValueError('Agent returned an invalid event stream.')
                    self._agent_stream_started = True
                    self.send_response(200)
                    self.send_header('Content-Type', 'text/event-stream; charset=utf-8')
                    self.send_header('X-Accel-Buffering', 'no')
                    self.send_header('Connection', 'close')
                    self.end_headers()
                    while True:
                        chunk = upstream.read1(16384)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        self.wfile.flush()
                    return
                if upstream.status == 204:
                    self.send_response(204)
                    self.end_headers()
                    return
                raw = upstream.read(2 * 1024 * 1024 + 1)
                if len(raw) > 2 * 1024 * 1024:
                    raise ValueError('Agent response is too large.')
                payload = json.loads(raw)
                if method == 'GET' and upstream.status == 200 and settings.external_agent_port:
                    key = {'/v1/backends': 'backends', '/v1/sessions': 'sessions', '/v1/sessions?tasks=1': 'sessions',
                           '/v1/health': 'backendCount'}.get(self.path)
                    if key:
                        other = HTTPConnection('127.0.0.1', settings.external_agent_port, timeout=10)
                        try:
                            other.request('GET', self.path)
                            result = other.getresponse()
                            raw_other = result.read(2 * 1024 * 1024 + 1)
                            if result.status == 200 and len(raw_other) <= 2 * 1024 * 1024:
                                payload[key] += json.loads(raw_other)[key]
                        except (OSError, ValueError, KeyError, TypeError, HTTPException):
                            pass  # An optional backend must not hide DSH.
                        finally:
                            other.close()
                if self.path == '/v1/providers' and method == 'GET' and upstream.status == 200 and not payload.get('active'):
                    # DSH stores the default separately from its provider catalog.
                    try:
                        default = json.loads((Path.home() / '.flagqai' / 'model.json').read_text())
                        if any(p.get('route') == default.get('provider') and default.get('model') in p.get('models', [])
                               for p in payload.get('configured', [])):
                            payload['active'] = default['provider']
                    except (OSError, ValueError, AttributeError, KeyError, TypeError):
                        pass
                if self.path in ('/v1/sessions', '/v1/sessions?tasks=1') and method == 'GET' and upstream.status == 200:
                    payload['sessions'] = [item for item in payload.get('sessions', [])
                                           if item.get('cwd') == cwd or worktrees.allowed(control, item, catalog=True)]
                if self.path == '/v1/sessions' and method == 'POST' and upstream.status in (200, 201) and data['cwd'] != cwd:
                    opened = payload.get('session', {})
                    if opened.get('cwd') != data['cwd'] or not worktrees.allowed(control, opened, bind=True):
                        return self.reply({'error': {'code': 'workspace_mismatch', 'message': 'Could not bind isolated chat.'}}, 403)
                if project and upstream.status == 202 and payload.get('receipt', {}).get('accepted') is False:
                    usage.refused(bound, data['clientMessageId'])
                if self.path == '/v1/sessions' and method == 'POST' and upstream.status == 201 and data.get('sessionId'):
                    usage.rebind(payload['session'])
                return self.reply(payload, upstream.status)
            except (BrokenPipeError, ConnectionResetError):
                return
            except (OSError, ValueError, socket.timeout, HTTPException):
                if suffix != 'events' or not getattr(self, '_agent_stream_started', False):
                    return self.reply({'error': {'code': 'harness_unavailable', 'message': 'Cannot reach FlagQAI. Start flagqai serve on the configured loopback port.'}}, 503)
            finally:
                connection.close()

        def history_preferences(self, mutation=False):
            root = Path(settings.agent_cwd or settings.web_root.parent).resolve()
            try:
                if not mutation: return self.reply({'trash': history_trash(root)})
                if self.headers.get('Content-Type', '').split(';')[0] != 'application/json': return self.reply({'error': 'Use application/json.'}, 415)
                size = int(self.headers.get('Content-Length', '0'))
                if not 0 < size <= 4096: raise ValueError('Invalid request size.')
                data = json.loads(self.rfile.read(size))
                if not isinstance(data, dict) or set(data) != {'backendId', 'sessionId', 'trashed'} or type(data['trashed']) is not bool or any(not isinstance(data[key], str) or not re.fullmatch(r'[a-zA-Z0-9._:-]{1,200}', data[key]) for key in ('backendId', 'sessionId')): raise ValueError('Invalid history preference.')
                connection = HTTPConnection('127.0.0.1', settings.harness_port, timeout=15)
                try:
                    connection.request('GET', '/v1/sessions'); response = connection.getresponse(); payload = json.loads(response.read(2 * 1024 * 1024))
                    if response.status != 200: return self.reply({'error': 'Cannot verify native session history.'}, 503)
                    item = next((item for item in payload.get('sessions', []) if item.get('backendId') == data['backendId'] and item.get('sessionId') == data['sessionId'] and (item.get('cwd') == str(root) or worktrees.allowed(control, item))), None)
                    if not item: return self.reply({'error': 'Session not found in this workspace.'}, 403)
                    if data['trashed'] and item.get('availability') == 'occupied': return self.reply({'error': 'This session is in use by another client.'}, 409)
                    if data['trashed'] and item.get('resourceId'):
                        connection.request('GET', '/v1/sessions/' + item['resourceId']); response = connection.getresponse(); current = json.loads(response.read(2 * 1024 * 1024))
                        if response.status != 200 or current.get('session', {}).get('status') != 'idle': return self.reply({'error': 'Finish the running session before moving it to Trash.'}, 409)
                finally: connection.close()
                return self.reply({'trash': history_trash(root, data['backendId'], data['sessionId'], data['trashed'])})
            except (ValueError, TypeError): return self.reply({'error': 'Cannot update history preferences. Native conversations are unchanged.'}, 400)
            except (OSError, HTTPException): return self.reply({'error': 'History preferences are unavailable. Native conversations are unchanged.'}, 503)

        def do_GET(self):
            if not self.allowed():
                return self.reply({'error': 'Only local same-origin access is allowed.'}, 403)
            if urlsplit(self.path).path == '/api/reviews':
                query = parse_qs(urlsplit(self.path).query)
                try:
                    return self.reply(reviews.watch(*(query.get(k,[None])[0] for k in ('project','model','detail'))))
                except (ValueError, TypeError, OSError) as error: return self.reply({'error':str(error)},400)
            if self.path == '/api/studies/library':
                return self.reply(studies.library())
            study = re.fullmatch(r'/api/studies(?:/([a-f0-9]{32}))?', self.path)
            if study:
                try: return self.reply(studies.read(study.group(1)))
                except KeyError: return self.reply({'error':'Study not found.'}, 404)
            if self.path.startswith('/api/workspace/events?'):
                try:
                    query = parse_qs(urlsplit(self.path).query)
                    after = int(query.get('after', ['0'])[0])
                    if after < 0: raise ValueError('Invalid cursor.')
                    return self.reply(bridge.events(query.get('client', [''])[0], query.get('session', [''])[0], after, query.get('request_id', [None])[0]))
                except (ValueError, TypeError) as error: return self.reply({'error': str(error)}, 400)
            if urlsplit(self.path).path.startswith('/api/projects'):
                try:
                    path = urlsplit(self.path).path
                    if path == '/api/projects': return self.reply(python_runs.projects.list())
                    if path == '/api/projects/folders':
                        folder = parse_qs(urlsplit(self.path).query).get('path', ['.'])[0]
                        return self.reply({**python_runs.projects.folders(folder),
                                           'nativePicker': python_runs.projects.native_picker})
                    browse = re.fullmatch(r'/api/projects/([a-f0-9]{32})/browse', path)
                    if browse:
                        params = parse_qs(urlsplit(self.path).query)
                        return self.reply(python_runs.projects.browse(
                            browse.group(1), folder=params.get('folder', [''])[0],
                            offset=params.get('offset', ['0'])[0], reveal=params.get('reveal', [''])[0],
                            query=params.get('q', [''])[0], limit=params.get('limit', ['100'])[0],
                            version=params.get('version', [''])[0], names=params.get('names', [''])[0]))
                    match = re.fullmatch(r'/api/projects/([a-f0-9]{32})(/file|/document)?', path)
                    if not match: return self.reply({'error': 'Project route not found.'}, 404)
                    if match.group(2):
                        params = parse_qs(urlsplit(self.path).query)
                        name = params.get('path', [''])[0]
                        if match.group(2) == '/document':
                            return self.reply(python_runs.projects.read(match.group(1), name, document=True,
                                                                       revision=params.get('revision', [None])[0]))
                        editor = params.get('editor') == ['1'] and name.lower().endswith(('.py', '.qasm'))
                        return self.reply(python_runs.projects.read(match.group(1), name, document=editor,
                                                                    revision=params.get('revision', [None])[0]))
                    return self.reply(python_runs.projects.tree(match.group(1), observe=True))
                except ProjectConflict as error: return self.reply({'error': str(error)}, 409)
                except (ValueError, OSError) as error: return self.reply({'error': str(error)}, 400)
            verification = re.fullmatch(r'/api/reproduction/(verify-[a-f0-9]{32})', self.path)
            if verification:
                try: return self.reply(reproductions.get(verification.group(1)))
                except (ValueError, TypeError, KeyError, OSError) as error: return self.reply({'error': str(error)}, 400)
            if self.path == '/api/research':
                return self.reply(research_packages.records())
            if self.path == '/api/research-runs':
                try:
                    return self.reply({'runs': list_research_runs(settings)})
                except (OSError, ValueError, TypeError, KeyError, ArithmeticError):
                    return self.reply({'error': 'Cannot read local research records. Check the saved evidence.'}, 409)
            saved_run = re.fullmatch(
                r'/api/research-runs/(invsqrt-([a-f0-9]{32}))(?:/files/([a-zA-Z0-9][a-zA-Z0-9._-]{0,127}))?',
                self.path,
            )
            if saved_run:
                identity, evidence_id, filename = saved_run.groups()
                try:
                    if filename is None:
                        record = read_research_run(settings, identity)
                        if record is None:
                            return self.reply({'error': 'Research run not found.'}, 404)
                        return self.reply({'run': record})
                    content = read_export(settings, evidence_id, filename)
                except (OSError, ValueError, TypeError, KeyError, ArithmeticError):
                    return self.reply({'error': 'Cannot read this research record or export. Check the saved evidence.'}, 409)
                self.send_response(200)
                self.send_header('Content-Type', 'application/octet-stream')
                self.send_header('Content-Disposition', f'attachment; filename="{filename}"')
                self.send_header('Content-Length', str(len(content)))
                self.end_headers()
                self.wfile.write(content)
                return
            export_match = re.fullmatch(r'/api/research/exports/([a-f0-9]{64})/file', self.path)
            if export_match:
                try:
                    content = research_packages.export_file(export_match.group(1))
                except FileNotFoundError:
                    return self.reply({'error': 'Research export not found.'}, 404)
                except (ValueError, OSError):
                    return self.reply({'error': 'Cannot read this research export. Check the saved package integrity.'}, 400)
                self.send_response(200)
                self.send_header('Content-Type', 'application/zip')
                self.send_header('Content-Disposition', 'attachment; filename="quantum-research.zip"')
                self.send_header('Content-Length', str(len(content)))
                self.end_headers()
                self.wfile.write(content)
                return
            research_match = re.fullmatch(r'/api/research/(research-[a-f0-9]{32})', self.path)
            if research_match:
                record = research_packages.get(research_match.group(1))
                return self.reply(record or {'error': 'Imported research not found.'}, 200 if record else 404)
            if self.path == '/api/experiments':
                return self.reply(experiments.records())
            record_match = re.fullmatch(r'/api/experiments/(fqx-[a-f0-9]{32})', self.path)
            if record_match:
                record = experiments.get(record_match.group(1))
                return self.reply(record or {'error': 'Experiment not found.'}, 200 if record else 404)
            match = re.fullmatch(r'/api/experiments/(fqx-[a-f0-9]{32})/file', self.path)
            if match:
                try:
                    content = experiments.file(match.group(1)).read_bytes()
                except FileNotFoundError:
                    return self.reply({'error': 'Experiment not found.'}, 404)
                self.send_response(200)
                self.send_header('Content-Type', 'application/vnd.flagquantum.experiment+zip')
                self.send_header('Content-Disposition', 'attachment; filename="experiment.fqx"')
                self.send_header('Content-Length', str(len(content)))
                self.end_headers()
                self.wfile.write(content)
                return
            task_file = re.fullmatch(r'/api/python/runs/([a-f0-9-]{36})/files/([a-f0-9]{64})', self.path)
            if task_file:
                try:
                    content = python_runs.collection_file(task_file.group(1), task_file.group(2)).read_bytes()
                except FileNotFoundError:
                    return self.reply({'error': 'Saved task file not found.'}, 404)
                self.send_response(200)
                self.send_header('Content-Type', 'application/octet-stream')
                self.send_header('Content-Disposition', 'attachment; filename="saved-output.fqx"')
                self.send_header('Content-Length', str(len(content)))
                self.end_headers()
                self.wfile.write(content)
                return
            if self.path == '/api/python/environment': return self.reply(python_runs.environment())
            notebook = re.fullmatch(r'/api/notebook-sessions/([a-f0-9]{32})', self.path)
            if notebook:
                try:
                    return self.reply(notebooks.read(notebook.group(1)))
                except FileNotFoundError as error:
                    return self.reply({'error': str(error)}, 404)
            environment_checks = re.fullmatch(r'/api/python/runs/([a-f0-9-]{36})/environment-checks', self.path)
            if environment_checks:
                try:
                    return self.reply(python_runs.environment_checks(environment_checks.group(1)))
                except FileNotFoundError:
                    return self.reply({'error': 'Recorded run inputs are unavailable.'}, 404)
                except (ValueError, KeyError, TypeError, OSError):
                    return self.reply({'error': 'Cannot verify recorded run inputs. No code was executed.'}, 409)
            evidence = re.fullmatch(r'/api/python/runs/([a-f0-9-]{36})/evidence', self.path)
            if evidence:
                try:
                    content = json.dumps(python_runs.evidence(evidence.group(1))).encode()
                except FileNotFoundError:
                    return self.reply({'error': 'Recorded run inputs are unavailable.'}, 404)
                except (ValueError, KeyError, TypeError, OSError):
                    return self.reply({'error': 'Cannot verify recorded run inputs. No code was executed.'}, 409)
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Disposition', 'attachment; filename="run-evidence.json"')
                self.send_header('Content-Length', str(len(content)))
                self.end_headers()
                self.wfile.write(content)
                return
            if self.path == '/api/python/runs': return self.reply([{key:run.get(key) for key in ('id','name','status','created_at','environment')} for run in python_runs.store.list()])
            if self.path.startswith('/api/python/runs/'):
                run = python_runs.get(self.path.split('/')[-1])
                return self.reply(run or {'error':'Python task not found.'}, 200 if run else 404)
            if self.path == '/api/agent/history-trash':
                return self.history_preferences()
            if self.path.startswith('/api/editor/files/'):
                try:
                    return self.reply(read_model(Path(settings.agent_cwd or settings.web_root.parent).resolve(), self.path[len('/api/editor/files/'):]))
                except FileNotFoundError:
                    return self.reply({'error': 'Shared model was removed. Your browser draft is retained.'}, 404)
                except (OSError, ValueError, UnicodeError):
                    return self.reply({'error': 'Cannot read shared model. Only regular UTF-8 .qasm or .py files up to 32 KiB are supported.'}, 400)
            if self.path == '/api/runtime':
                report = diagnostics(environments.snapshot() if environments else settings)
                if environments:
                    report['revision'] = environments.describe()['revision']
                    if report['revision']:
                        report['localSdkAtStartup'] = None
                    try:
                        report['install'] = local_setup.availability(settings.database_path.parent)
                    except OSError:
                        report['install'] = 'unavailable'
                return self.reply(report)
            if self.path == '/api/agent':
                return self.reply({'cwd': str(Path(settings.agent_cwd or settings.web_root.parent).resolve()),
                                   'worktrees': worktrees.locations(control)})
            if self.path.startswith('/v1/'):
                return self.agent_proxy('GET')
            if self.path == '/api/execution-profile':
                return self.reply(service.execution_profiles.describe()) if environments else self.reply({'error':'Execution selection is unavailable for this adapter.'}, 404)
            if self.path == '/api/compute-environment/nodes' and environments:
                registry = environments.registry()
                for node in registry['nodes']:
                    if node['config']['transport'] == 'ssh':
                        node['ssh_connected'] = remote_files.ssh.connected(node['id'])
                return self.reply(registry)
            if self.path == '/api/compute-environment':
                return self.reply(environments.describe()) if environments else self.reply({'error':'Compute selection is unavailable for this adapter.'}, 404)
            if self.path == '/api/health':
                return self.reply(service.health())
            if self.path == '/api/jobs':
                return self.reply(service.list_jobs() + [record['job'] for record in experiments.records() if record.get('job')])
            if self.path.startswith('/api/jobs/'):
                identity = self.path.split('/')[-1]
                job = service.get_job(identity) or (experiments.get(identity) or {}).get('job')
                return self.reply(job or {'error': 'Job not found.'}, 200 if job else 404)
            if self.path.startswith('/api/'):
                return self.reply({'error': 'Not found.'}, 404)
            return super().do_GET()

        def do_DELETE(self):
            if not self.allowed():
                return self.reply({'error': 'Only local same-origin access is allowed.'}, 403)
            return self.agent_proxy('DELETE')

        def do_POST(self):
            if not self.allowed():
                return self.reply({'error': 'Only local same-origin access is allowed.'}, 403)
            if self.path in ('/api/credentials', '/api/github', '/api/quafu'):
                if (self.headers.get('Origin') != 'http://' + self.headers['Host'] or
                        self.headers.get('X-FlagQAI-Workspace') != 'credentials' or
                        self.headers.get_content_type() != 'application/json'):
                    return self.reply({'error': 'Forbidden'}, 403)
                try:
                    size = int(self.headers.get('Content-Length', '0'))
                    if not 0 < size <= 1024 * 1024:
                        return self.reply({'error': 'Invalid request size'}, 413)
                    body = json.loads(self.rfile.read(size))
                    if self.path == '/api/quafu':
                        try:
                            result = quafu.request(body)
                        except QuafuError as error:
                            return self.reply({'error': str(error)}, 409)
                        except Exception:
                            return self.reply({'error': 'unavailable'}, 503)
                    elif self.path == '/api/github':
                        try:
                            result = github.request(body)
                        except Refused as error:
                            return self.reply({'error': str(error)}, 409)
                        except Exception:
                            return self.reply({'error': 'unavailable'}, 503)
                    else:
                        result = credentials.request(body)
                except CredentialConflict:
                    return self.reply({'error': 'Changed'}, 409)
                except (ValueError, RecursionError):
                    return self.reply({'error': 'Invalid request'}, 400)
                except Exception:
                    # Native provider messages may include sensitive details.
                    return self.reply({'error': 'System storage unavailable'}, 503)
                return self.reply(result)
            if self.path == '/api/runtime/local-setup':
                if (not environments or self.headers.get('Origin') != 'http://' + self.headers['Host']
                        or self.headers.get('X-FlagQAI-Workspace') != 'local-setup'
                        or self.headers.get_content_type() != 'application/json'):
                    return self.reply({'error': 'Forbidden'}, 403)
                try:
                    length = int(self.headers.get('Content-Length', '0'))
                    if not 0 < length <= 256:
                        raise ValueError()
                    data = json.loads(self.rfile.read(length))
                    if (not isinstance(data, dict) or set(data) != {'confirmed', 'revision'}
                            or data['confirmed'] is not True or type(data['revision']) is not int):
                        raise ValueError()
                except ValueError:
                    return self.reply({'error': 'Confirm local installation first.'}, 400)
                try:
                    result = local_setup.provision(environments, python_runs, data['revision'])
                except Exception:
                    return self.reply({'error': 'Local environment setup failed. Check disk space, SDK source and network access.'}, 409)
                return self.reply(result)
            if self.path == '/api/agent/provider-latency':
                if not probes.acquire(blocking=False):
                    return self.reply({'error': 'Busy'}, 429)
                try:
                    size = int(self.headers.get('Content-Length', '0'))
                    if self.headers.get_content_type() != 'application/json' or not 0 < size <= 4096:
                        raise ValueError()
                    return self.reply(provider_latency(json.loads(self.rfile.read(size))))
                except (ValueError, TypeError):
                    return self.reply({'error': 'Invalid provider selection'}, 400)
                finally:
                    probes.release()
            if self.path == '/api/remote-terminal' and remote_files:
                try:
                    size = int(self.headers.get('Content-Length', '0'))
                    if self.headers.get_content_type() != 'application/json' or not 0 < size <= 65536:
                        raise ValueError('Use bounded terminal JSON.')
                    data = json.loads(self.rfile.read(size))
                    if not isinstance(data, dict):
                        raise ValueError('Invalid terminal request.')
                    if data.get('action') != 'start':
                        terminals.control(data)
                        return self.reply({'ok': True})
                    key, shell = terminals.start(data)
                except (ValueError, TypeError, OSError) as error:
                    return self.reply({'error': str(error)}, 400)
                return terminals.stream(self, key, shell)
            if self.path == '/api/remote-files' and remote_files:
                try:
                    size = int(self.headers.get('Content-Length', '0'))
                    if self.headers.get_content_type() != 'application/json' or not 0 < size <= 7 * 1024 * 1024:
                        raise ValueError('Use bounded remote file JSON.')
                    data = json.loads(self.rfile.read(size))
                    if isinstance(data, dict) and data.get('action') == 'disconnect':
                        return self.reply(remote_files.disconnect(data.get('node_id'), terminals))
                    result = remote_files.request(data)
                    return self.reply(result, 409 if result.get('conflict') else 400 if 'error' in result else 200)
                except (ValueError, TypeError, OSError, KeyError) as error:
                    return self.reply({'error': str(error)}, 400)
            if self.path == '/api/reviews':
                try:
                    size = int(self.headers.get('Content-Length','0'))
                    if self.headers.get_content_type() != 'application/json' or not 0 < size <= 1024*1024:
                        raise ValueError('Use a JSON review request up to 1 MiB.')
                    return self.reply(reviews.apply(json.loads(self.rfile.read(size))))
                except ProjectConflict as error: return self.reply({'error':str(error)},409)
                except (ValueError, TypeError, OSError) as error: return self.reply({'error':str(error)},400)
            study = re.fullmatch(r'/api/studies(?:/([a-f0-9]{32})/(pause|resume|cancel|organize))?', self.path)
            if study:
                try:
                    size = int(self.headers.get('Content-Length', '0'))
                    if self.headers.get_content_type() != 'application/json' or not 0 < size <= 256*1024:
                        raise ValueError('Use bounded study JSON.')
                    data=json.loads(self.rfile.read(size))
                    if not isinstance(data,dict): raise ValueError('Use a study object.')
                    if study.group(2) == 'organize':
                        return self.reply(studies.organize(study.group(1), data))
                    return self.reply(studies.change(self.server.server_port,data,*study.groups()),202)
                except KeyError: return self.reply({'error':'Study not found.'},404)
                except ValueError as error: return self.reply({'error':str(error)},400)
                except OSError: return self.reply({'error':'Check the local research service.'},503)
            notebook = re.fullmatch(r'/api/notebook-sessions(?:/import|/([a-f0-9]{32})/(save|execute|interrupt|restart|assist))?', self.path)
            if notebook:
                try:
                    length = int(self.headers.get('Content-Length', '0'))
                    if self.headers.get('Content-Type', '').split(';')[0] != 'application/json' or not 0 < length <= 1024 * 1024:
                        raise ValueError('Use bounded notebook JSON.')
                    data = json.loads(self.rfile.read(length))
                    if not isinstance(data, dict):
                        raise ValueError('Use a notebook object.')
                    key, action = notebook.groups()
                    if self.path.endswith('/import'): return self.reply(notebooks.import_notebook(data), 201)
                    if not key: return self.reply(notebooks.create(data), 201)
                    if action == 'assist': return self.reply(notebooks.assist(key, data))
                    if action == 'save': return self.reply(notebooks.save(key, data))
                    if action == 'execute': return self.reply(notebooks.execute(key, data), 202)
                    return self.reply(notebooks.control(key, action))
                except ProjectConflict as error: return self.reply({'error': str(error)}, 409)
                except FileNotFoundError as error: return self.reply({'error': str(error)}, 404)
                except (ValueError, KeyError, TypeError) as error: return self.reply({'error': str(error)}, 400)
                except OSError: return self.reply({'error': 'Cannot access notebook workspace. Saved drafts are retained.'}, 503)
            research_action = re.fullmatch(
                r'/api/research-runs/(invsqrt-[a-f0-9]{32})/(baseline|revision|decision|coordination)', self.path,
            )
            if research_action:
                identity, action = research_action.groups()
                try:
                    length = int(self.headers.get('Content-Length', '0'))
                    limit = 262144 if action in ('revision', 'coordination') else 4096
                    if self.headers.get('Content-Type', '').split(';')[0] != 'application/json' or not 0 < length <= limit:
                        raise ValueError('Use bounded JSON for research changes.')
                    data = json.loads(self.rfile.read(length))
                except (ValueError, TypeError):
                    return self.reply({'error': 'Invalid research change body.'}, 400)
                try:
                    if action == 'coordination':
                        from .research_coordination import ResearchCoordination
                        if not isinstance(data, dict) or data.get('action') not in ('constraints', 'recommend', 'confirm_plan', 'reject_plan'):
                            raise ValueError('Only constraint review actions are available here.')
                        if not read_research_run(settings, identity):
                            raise ValueError('The selected research record is unavailable.')
                        coordination = ResearchCoordination(settings)
                        owner = data.get('coordinator_session_id')
                        project = data.get('project_id', 'study-invsqrt')
                        if not any(item['coordinator_session_id'] == owner and item['project_id'] == project
                                   for item in coordination.projects_for_run(identity)):
                            raise ValueError('This coordinator is not linked to the selected research record.')
                        return self.reply(coordination.act(owner, {
                            key: value for key, value in data.items() if key != 'coordinator_session_id'
                        }, actor='user'))
                    if action == 'baseline':
                        return self.reply({'baseline': update_baseline(settings, identity, data)})
                    if action == 'decision':
                        runtime = environments.snapshot() if environments else settings
                        decide_candidate(runtime, identity, data)
                        return self.reply({'run': read_research_run(settings, identity)})
                    return self.reply(propose_candidate(settings, identity, data))
                except ValueError as error:
                    return self.reply({'error': str(error)}, 409)
                except (OSError, TypeError, KeyError, ArithmeticError):
                    return self.reply({'error': 'Cannot save the research change. Check the archived evidence.'}, 409)
            if self.path in ('/api/execution-profile/check', '/api/execution-profile/activate'):
                if not environments:
                    return self.reply({'error':'Execution selection is unavailable for this adapter.'}, 404)
                try:
                    length = int(self.headers.get('Content-Length', '0'))
                    if self.headers.get('Content-Type', '').split(';')[0] != 'application/json' or not 0 < length <= 4096:
                        raise ValueError('Use bounded JSON execution settings.')
                    data = json.loads(self.rfile.read(length))
                    if self.path.endswith('/check'):
                        return self.reply(service.execution_profiles.discover(python_runs))
                    return self.reply(service.execution_profiles.activate(data))
                except (ValueError, TypeError, OSError, RuntimeError) as error:
                    return self.reply({'error':str(error)}, 400)
            if self.path in ('/api/compute-environment/hosts', '/api/compute-environment/discover', '/api/compute-environment/repair', '/api/compute-environment/check', '/api/compute-environment/activate', '/api/compute-environment/nodes'):
                if not environments:
                    return self.reply({'error':'Compute selection is unavailable for this adapter.'}, 404)
                try:
                    length = int(self.headers.get('Content-Length', '0'))
                    if self.headers.get('Content-Type', '').split(';')[0] != 'application/json' or not 0 < length <= 8192:
                        raise ValueError('Use bounded JSON compute settings.')
                    data = json.loads(self.rfile.read(length))
                    if self.path.endswith('/hosts'):
                        from .compute_setup import hosts
                        return self.reply({'hosts':hosts()})
                    if self.path.endswith(('/discover','/repair')):
                        from .compute_setup import setup
                        repair = self.path.endswith('/repair')
                        if repair and (not isinstance(data, dict) or data.get('confirmed') is not True):
                            raise ValueError('Confirm SDK installation first.')
                        return self.reply(setup(environments.validate(data.get('config') if repair else data), repair))
                    if self.path.endswith('/check'):
                        return self.reply(environments.check(data, python_runs))
                    if self.path.endswith('/nodes'):
                        if (isinstance(data, dict) and data.get('action') == 'delete'
                                and isinstance(data.get('node_id'), str)
                                and remote_files.ssh.connected(data['node_id'])):
                            raise ValueError('Disconnect SSH before deleting this node.')
                        return self.reply(environments.edit_nodes(data))
                    return self.reply(environments.activate(data))
                except (ValueError, TypeError, OSError, RuntimeError) as error:
                    return self.reply({'error':str(error)}, 400)
            if self.path.startswith('/api/projects'):
                try:
                    length = int(self.headers.get('Content-Length', '0'))
                    limit = 6 * 1024 * 1024 if self.path.endswith('/source-control') else 128 * 1024
                    if re.fullmatch(r'/api/projects/[a-f0-9]{32}/document', self.path):
                        # JSON can escape each byte as a six-character Unicode sequence.
                        limit = 6 * DOCUMENT_LIMIT + 4096
                    if self.headers.get('Content-Type', '').split(';')[0] != 'application/json' or not 0 < length <= limit:
                        raise ValueError('Use a bounded JSON project request.')
                    data = json.loads(self.rfile.read(length))
                    if self.path == '/api/projects/pick-folder':
                        if self.headers.get('Origin') != 'http://' + self.headers['Host']:
                            return self.reply({'error': 'Local browser required.'}, 403)
                        return self.reply(python_runs.projects.pick_folder(data.get('path')))
                    task_match = re.fullmatch(r'/api/projects/([a-f0-9]{32})/task', self.path)
                    if task_match:
                        return self.reply(tasks.handle(task_match.group(1), data, self.server.server_port))
                    control_match = re.fullmatch(r'/api/projects/([a-f0-9]{32})/source-control', self.path)
                    if control_match:
                        if data.get('action') == 'turn-begin' and usage.report(control_match.group(1), summary=True)['ratio'] >= 1:
                            raise ProjectConflict('Project budget reached. Review the budget in Task center.')
                        if data.get('action') in ('project-usage', 'project-budget'):
                            identity = control_match.group(1)
                            control.projects.get(identity)
                            if data['action'] == 'project-budget':
                                if self.headers.get('Origin') != 'http://' + self.headers['Host']:
                                    return self.reply({'error': 'Local browser required.'}, 403)
                                return self.reply(usage.report(identity, data.get('limits', False)))
                            return self.reply(usage.report(identity, summary=data.get("summary") is True))
                        if data.get('action') in ('worktree-check', 'worktree-release'):
                            if self.headers.get('Origin') != 'http://' + self.headers['Host']:
                                return self.reply({'error': 'Local browser required.'}, 403)
                            port = settings.external_agent_port if data.get('backendId') in ('codex', 'claude') else settings.harness_port
                            if not port:
                                raise ProjectConflict('Agent service unavailable.')
                            with checkout_lock:
                                connection = HTTPConnection('127.0.0.1', port, timeout=8)
                                try:
                                    connection.request('GET', '/v1/sessions')
                                    result = connection.getresponse()
                                    if result.status != 200:
                                        raise ProjectConflict('Cannot verify session availability.')
                                    catalog = json.loads(result.read(2 * 1024 * 1024)).get('sessions')
                                    if not isinstance(catalog, list):
                                        raise ProjectConflict('Cannot verify session availability.')
                                except HTTPException as error:
                                    raise ProjectConflict('Agent service unavailable.') from error
                                finally:
                                    connection.close()
                                return self.reply(worktrees.release(control, control_match.group(1), data, catalog,
                                                                   preview=data['action'] == 'worktree-check'))
                        return self.reply(control.handle(control_match.group(1), data))
                    if self.path == '/api/projects/notebook/check':
                        _, _, bundle, _ = notebook_bundle(settings.web_root, data.get('id'))
                        report, _ = check_environment(python_runs, bundle['files'], bundle['entry'])
                        return self.reply(report)
                    if self.path == '/api/projects/notebook':
                        return self.reply(create_notebook_project(python_runs.projects, settings.web_root, data.get('id'), data.get('request_id')))
                    if self.path == '/api/projects':
                        project = python_runs.projects.open(data.get('path'), data.get('create') is True,
                                                            exclusive=data.get('exclusive') is True)
                        reviews.watch(project=project['id'])
                        return self.reply(project)
                    match = re.fullmatch(r'/api/projects/([a-f0-9]{32})/(file|file-action|run|artifact|search-files|document)', self.path)
                    if not match: return self.reply({'error': 'Project route not found.'}, 404)
                    identity, operation = match.groups()
                    if operation == 'document' and data.get('create') is True:
                        return self.reply(python_runs.projects.create_document(identity, data.get('path'), data.get('source')))
                    if operation == 'document':
                        return self.reply(python_runs.projects.write(identity, data.get('path'), data.get('source'),
                                                                     data.get('expected_revision'), document=True))
                    if operation == 'search-files':
                        paths = data.get('paths')
                        if not isinstance(paths, list) or len(paths) > 32 or not all(isinstance(p, str) for p in paths):
                            raise ValueError('Expected up to 32 source paths.')
                        return self.reply(python_runs.projects.search_files(
                            identity, paths, documents=data.get('documents') is True,
                            bounded=data.get('bounded') is True))
                    if operation == 'file-action':
                        return self.reply(python_runs.projects.file_action(identity, data))
                    if operation == 'file':
                        return self.reply(reviews.save(identity,data))
                    if operation == 'run': return self.reply(python_runs.submit_project({**data, 'project_id': identity}), 202)
                    return self.reply(python_runs.projects.artifact(identity, data.get('path'), experiments))
                except ProjectConflict as error: return self.reply({'error': str(error)}, 409)
                except (ValueError, OSError, TypeError, AttributeError) as error: return self.reply({'error': str(error)}, 400)
            if urlsplit(self.path).path == '/api/experiments':
                if self.headers.get('Content-Type', '').split(';')[0] != 'application/octet-stream':
                    return self.reply({'error': 'Use application/octet-stream for .fqx files.'}, 415)
                try:
                    length = int(self.headers.get('Content-Length', '0'))
                    if not 0 < length <= MAX_UPLOAD_BYTES:
                        raise ValueError('Upload an .fqx experiment no larger than 16 MiB.')
                    filename = parse_qs(urlsplit(self.path).query).get('name', ['experiment.fqx'])[0]
                    return self.reply(experiments.import_file(self.rfile.read(length), filename), 201)
                except (ValueError, TypeError) as error:
                    return self.reply({'error': str(error)}, 400)
                except OSError:
                    return self.reply({'error': 'Cannot store experiment. Check the local SDK runtime and disk access.'}, 503)
            if self.path in ('/api/python/check', '/api/python/runs', '/api/python/repair-check') or re.fullmatch(r'/api/python/runs/[a-f0-9-]{36}/(?:cancel|collect|environment-checks)', self.path):
                try:
                    length = int(self.headers.get('Content-Length', '0'))
                    if self.headers.get('Content-Type','').split(';')[0] != 'application/json' or not 0 < length <= 256*1024: raise ValueError('Use a bounded JSON request.')
                    data = json.loads(self.rfile.read(length))
                    if self.path == '/api/python/check': return self.reply({'diagnostic':python_runs.validate(data.get('source'))})
                    if self.path.endswith('/cancel'): return self.reply(python_runs.cancel(self.path.split('/')[-2]))
                    if self.path.endswith('/collect'): return self.reply(python_runs.recollect(self.path.split('/')[-2]))
                    if self.path.endswith('/environment-checks'): return self.reply(python_runs.environment_checks(self.path.split('/')[-2], check=True))
                    if self.path == '/api/python/repair-check':
                        return self.reply(python_runs.submit({'source': data['source'], 'name': 'Agent repair check'}, isolated=True), 202)
                    return self.reply(python_runs.submit(data), 202)
                except FileNotFoundError: return self.reply({'error': 'Recorded run inputs are unavailable.'}, 404)
                except KeyError: return self.reply({'error': 'Cannot verify recorded inputs. No code was executed.'}, 409)
                except (ValueError, TypeError, AttributeError) as error: return self.reply({'error':str(error)}, 400)
                except OSError: return self.reply({'error':'Cannot read retained experiments. Check local disk access.'}, 503)
            if self.path in ('/api/workspace/context', '/api/workspace/actions'):
                try:
                    if self.headers.get('Content-Type', '').split(';')[0] != 'application/json': raise ValueError('Use application/json.')
                    length = int(self.headers.get('Content-Length', '0'))
                    if not 0 < length <= 256 * 1024: raise ValueError('Invalid action size.')
                    data = json.loads(self.rfile.read(length))
                    if not isinstance(data, dict): raise ValueError('Use an object.')
                    return self.reply(bridge.publish(data) if self.path.endswith('/context') else bridge.act(data))
                except BridgeConflict as error: return self.reply({'error': str(error)}, 409)
                except (ValueError, TypeError, AttributeError) as error: return self.reply({'error': str(error)}, 400)
                except QueueFullError as error: return self.reply({'error': str(error)}, 429)
                except Exception as error: return self.reply({'error': str(error)}, 502)
            if self.path == '/api/agent/history-trash':
                return self.history_preferences(True)
            if self.path.startswith('/v1/'):
                if self.path == '/v1/sessions':
                    with checkout_lock:
                        return self.agent_proxy('POST')
                return self.agent_proxy('POST')
            if self.path in ('/api/reproduction/check', '/api/reproduction/start', '/api/reproduction/list'):
                try:
                    length = int(self.headers.get('Content-Length', '0'))
                    if self.headers.get('Content-Type', '').split(';')[0] != 'application/json' or not 0 < length <= 4096: raise ValueError('Use a bounded JSON request.')
                    request = json.loads(self.rfile.read(length))
                    if not isinstance(request, dict): raise ValueError('Use a JSON object.')
                    if self.path.endswith('/check'): return self.reply(reproductions.check(request))
                    if self.path.endswith('/list'): return self.reply(reproductions.list(request))
                    return self.reply(reproductions.start(request.get('id')), 202)
                except (ValueError, TypeError, KeyError, OSError, RuntimeError) as error: return self.reply({'error': str(error)}, 400)
            if self.path in ('/api/research/import', '/api/research/export'):
                try:
                    length = int(self.headers.get('Content-Length', '0'))
                    limit = MAX_PACKAGE if self.path.endswith('/import') else 8 * 1024 * 1024
                    if not 0 < length <= limit: raise ValueError('Research request is too large or empty.')
                    raw = self.rfile.read(length)
                    if self.path.endswith('/import'):
                        if self.headers.get('Content-Type', '').split(';')[0] != 'application/zip': raise ValueError('Use a research ZIP file.')
                        return self.reply(research_packages.import_package(raw, unquote(self.headers.get('X-Filename', 'research.zip'))), 201)
                    if self.headers.get('Content-Type', '').split(';')[0] != 'application/json': raise ValueError('Use application/json.')
                    request = json.loads(raw)
                    if not isinstance(request, dict): raise ValueError('Use a JSON object.')
                    content = research_packages.export(request)
                    self.send_response(200)
                    self.send_header('Content-Type', 'application/zip')
                    self.send_header('Content-Disposition', 'attachment; filename="qaoa-research.zip"')
                    self.send_header('Content-Length', str(len(content)))
                    self.end_headers()
                    self.wfile.write(content)
                    return
                except (ValueError, TypeError, OSError, KeyError) as error:
                    return self.reply({'error': str(error)}, 400)
            if self.path == '/api/editor/files':
                if self.headers.get('Content-Type', '').split(';')[0] != 'application/json':
                    return self.reply({'error': 'Use application/json.'}, 415)
                try:
                    length = int(self.headers.get('Content-Length', '0'))
                    if not 0 < length <= 256 * 1024:
                        raise ValueError('Invalid request size.')
                    data = json.loads(self.rfile.read(length))
                    item = create_model(Path(settings.agent_cwd or settings.web_root.parent).resolve(), data.get('source'), data.get('language','qasm'))
                    reviews.watch(model=item['id'])
                    return self.reply(item,201)
                except (OSError, ValueError, TypeError, AttributeError):
                    return self.reply({'error': 'Cannot share model. Use UTF-8 source up to 32 KiB in this workspace.'}, 400)
            if self.path not in ('/api/compile', '/api/jobs'):
                return self.reply({'error': 'Not found.'}, 404)
            if self.headers.get('Content-Type', '').split(';')[0] != 'application/json':
                return self.reply({'error': 'Use application/json.'}, 415)
            try:
                length = int(self.headers.get('Content-Length', '0'))
                if not 0 < length <= LIMITS['request_bytes']:
                    raise ValueError('Invalid request size.')
                data = json.loads(self.rfile.read(length))
                if self.path == '/api/compile':
                    return self.reply(service.compile(data))
                return self.reply(service.submit(data), 202)
            except (ValueError, TypeError, AttributeError) as error:
                self.reply({'error': str(error)}, 400)
            except QueueFullError as error:
                self.reply({'error': str(error)}, 429)
            except Exception as error:
                self.reply({'error': str(error)}, 502)

    class WorkspaceHTTPServer(ThreadingHTTPServer):
        # A reload opens static assets and several parallel API connections at once.
        request_queue_size = 64

    server = WorkspaceHTTPServer(('127.0.0.1', settings.port), WorkspaceHandler)
    original_close = server.server_close
    def close():
        usage.close()
        with tasks.projects.lock:
            for stop in tasks.active.values(): stop.set()
        terminals.close()
        if remote_files:
            remote_files.ssh.close()
        notebooks.close()
        python_runs.close()
        original_close()
    server.server_close = close
    return server
