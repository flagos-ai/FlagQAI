"""Bounded local input discovery for revision-checked Python editor runs."""
import ast
from pathlib import PurePosixPath

from .projects import BUNDLE_LIMIT, FILE_LIMIT, TEXT_LIMIT, ProjectConflict, parts


def entry_inputs(projects, identity, entry, draft, revision):
    # The worker puts the entry directory and snapshot root on sys.path.
    # Never import modules in the service, follow links or copy the host tree.
    files = {}
    probes = set()
    total = 0
    queue = []
    roots = list(dict.fromkeys((PurePosixPath(entry).parent, PurePosixPath('.'))))

    def include(path):
        nonlocal total
        name = str(path)
        if name in probes:
            return
        if len(probes) >= 4096:
            raise ValueError('Too many local import candidates. Choose a smaller entry.')
        parts(name)
        probes.add(name)
        try:
            item = projects.read(identity, name)
        except FileNotFoundError:
            if name == entry:
                raise ProjectConflict('Python entry file not found.')
            return
        if name == entry and item['revision'] != revision:
            raise ProjectConflict('The entry file changed on disk. Review incoming changes before running.')
        text = item['source']
        total += len(text.encode())
        if len(files) >= FILE_LIMIT or total > BUNDLE_LIMIT:
            raise ValueError('Entry dependencies exceed 64 files or 512 KiB.')
        files[name] = text
        if name.endswith('.py'):
            queue.append((path, draft if name == entry and draft is not None else text))

    def module(root, names):
        current = root
        for index, name in enumerate(names):
            if not name.isidentifier():
                raise ValueError('Unsupported local import path.')
            current = current / name
            include(current / '__init__.py')
            if index == len(names) - 1:
                include(current.with_suffix('.py'))

    if draft is not None and (not isinstance(draft, str) or len(draft.encode()) > TEXT_LIMIT):
        raise ValueError('Entry draft exceeds 32 KiB.')
    include(PurePosixPath(entry))
    while queue:
        path, text = queue.pop()
        try:
            parsed = ast.parse(text, filename=str(path))
        except (SyntaxError, RecursionError, ValueError) as error:
            raise ValueError(f'Cannot resolve imports in {path}: {error}') from error
        for node in ast.walk(parsed):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    for root in roots:
                        module(root, alias.name.split('.'))
            elif isinstance(node, ast.ImportFrom):
                if node.level > len(path.parts):
                    raise ValueError(f'Relative import outside project in {path}.')
                bases = [path.parents[node.level - 1]] if node.level else roots
                names = node.module.split('.') if node.module else []
                for root in bases:
                    module(root, names)
                    for alias in node.names:
                        if alias.name != '*':
                            module(root, names + [alias.name])
            elif isinstance(node, ast.Call):
                fn = getattr(node.func, 'id', None) or getattr(node.func, 'attr', None)
                if fn in ('__import__', 'import_module'):
                    raise ValueError(f'Dynamic imports in {path} require a complete project snapshot.')
                if fn == 'open' and node.args and isinstance(node.args[0], ast.Constant):
                    name = node.args[0].value
                    if isinstance(name, str) and name.endswith('.qasm'):
                        parts(name)
                        include(PurePosixPath(name))
    return files
