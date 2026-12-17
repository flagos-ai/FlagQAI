"""Embedded in the remote Python command. No provider credentials or local paths."""
def launch(binary, agent, settings):
    import json
    import os
    import subprocess
    import sys
    import tempfile
    import termios
    import tty

    # Receive only the relay's short-lived capability, never in argv or a file.
    old = termios.tcgetattr(0)
    try:
        tty.setraw(0)
        os.write(1, b'FQ-RELAY-READY\n')
        token = sys.stdin.buffer.readline(66).strip()
        if len(token) != 64:
            raise SystemExit('Local model handshake failed.')
    finally:
        termios.tcsetattr(0, termios.TCSANOW, old)
    variable = 'FQ_TERMINAL_RELAY'
    os.environ[variable] = token.decode('ascii')
    base = 'http://127.0.0.1:' + str(settings['port']) + '/v1'
    model = settings['model']
    if agent == 'codex':
        options = {
            'model_provider': 'fq_session',
            'model': model,
            'model_providers.fq_session.name': 'FlagQAI Local',
            'model_providers.fq_session.base_url': base,
            'model_providers.fq_session.env_key': variable,
            'model_providers.fq_session.wire_api': 'responses',
            'model_providers.fq_session.requires_openai_auth': False,
        }
        args = [binary]
        for name, value in options.items():
            args.extend(['-c', name + '=' + json.dumps(value)])
        os.execv(binary, args)

    provider = {'apiKeyEnv': variable, 'baseURL': base, 'api': settings['api'],
                'models': [{'id': model}]}
    patch = [
        {'id': 'llm-pi-ai', 'config': {'providers': {'fq-session': provider}}},
        {'id': 'flagqai', 'config': {'provider': 'fq-session', 'model': model,
                                     'fullscreen': True, 'backend': 'dsh'}},
    ]
    with tempfile.TemporaryDirectory(prefix='fq-model-') as directory:
        path = os.path.join(directory, 'relay.json')
        with open(path, 'w') as f:
            json.dump(patch, f)
        raise SystemExit(subprocess.call([binary, '--patch', path]))
