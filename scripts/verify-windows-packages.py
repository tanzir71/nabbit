"""Inspect owned MSI/NSIS packages without installing or executing their payloads."""

import argparse
import ctypes
from ctypes import wintypes
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import struct
import subprocess
import uuid
import xml.etree.ElementTree as ET


def digest(path):
    result = hashlib.sha256()
    with path.open('rb') as source:
        for block in iter(lambda: source.read(1024 * 1024), b''):
            result.update(block)
    return result.hexdigest()


def pe(path):
    with path.open('rb') as source:
        header = source.read(64)
        assert header[:2] == b'MZ', f'Not a PE image: {path}'
        source.seek(struct.unpack_from('<I', header, 0x3C)[0])
        header = source.read(26)
    assert header[:4] == b'PE\0\0', path
    return {'machine': struct.unpack_from('<H', header, 4)[0],
            'optionalHeaderMagic': struct.unpack_from('<H', header, 24)[0]}


def app_variants(msi, nsis, source):
    """Allow only Tauri's three-byte per-installer bundle tag to differ."""
    assert len(msi) == len(nsis) == len(source), 'App variants have different lengths'
    prefix = b'__TAURI_BUNDLE_TYPE_VAR_'
    candidates = []
    position = 0
    while (position := msi.find(prefix, position)) >= 0:
        tag = position + len(prefix)
        if (msi[tag:tag+3] == b'MSI' and nsis[position:tag] == prefix
                and nsis[tag:tag+3] == b'NSS' and source[position:tag] == prefix
                and source[tag:tag+3] in (b'UNK', b'MSI', b'NSS')
                and msi[:tag] == nsis[:tag] == source[:tag]
                and msi[tag+3:] == nsis[tag+3:] == source[tag+3:]):
            candidates.append(tag)
        position = tag
    assert len(candidates) == 1, 'App variants differ beyond one expected Tauri bundle tag'
    offset = candidates[0]
    normalized = msi[:offset] + b'UNK' + msi[offset+3:]
    return {'byteOffset': offset, 'bytesReplaced': 3, 'msiTag': 'MSI', 'nsisTag': 'NSS',
            'finalBuildOutputTag': source[offset:offset+3].decode('ascii'),
            'normalizedTag': 'UNK', 'normalizedSha256': hashlib.sha256(normalized).hexdigest(),
            'allOtherBytesIdentical': True}


def msi_uri_command(value, app_id):
    # Windows Installer supports both full and short File-table references in
    # Registry.Value. Keep the executable and sole quoted URI argument exact.
    return value in {f'"[#{app_id}]" "%1"', f'"[!{app_id}]" "%1"'}


class MsiDatabase:
    """Only query APIs are exposed; MSIDBOPEN_READONLY is the null mode."""

    def __init__(self, path):
        self.api = ctypes.WinDLL('msi')
        uint = ctypes.c_uint
        out = ctypes.POINTER(uint)
        self.api.MsiOpenDatabaseW.argtypes = [wintypes.LPCWSTR, ctypes.c_void_p, out]
        self.api.MsiDatabaseOpenViewW.argtypes = [uint, wintypes.LPCWSTR, out]
        self.api.MsiViewExecute.argtypes = [uint, uint]
        self.api.MsiViewFetch.argtypes = [uint, out]
        self.api.MsiRecordGetStringW.argtypes = [uint, uint, wintypes.LPWSTR, out]
        self.api.MsiGetSummaryInformationW.argtypes = [uint, wintypes.LPCWSTR, uint, out]
        self.api.MsiSummaryInfoGetPropertyW.argtypes = [uint, uint, out, ctypes.POINTER(ctypes.c_int),
                                                      ctypes.POINTER(wintypes.FILETIME), wintypes.LPWSTR, out]
        self.api.MsiCloseHandle.argtypes = [uint]
        self.api.MsiViewClose.argtypes = [uint]
        self.handle = uint()
        self.check(self.api.MsiOpenDatabaseW(str(path), None, ctypes.byref(self.handle)))

    @staticmethod
    def check(result):
        assert result == 0, f'Windows Installer query error {result}'

    def rows(self, table, columns):
        assert all(re.fullmatch(r'[A-Za-z_]+', name) for name in [table, *columns])
        query = 'SELECT ' + ', '.join(f'`{name}`' for name in columns) + f' FROM `{table}`'
        view = ctypes.c_uint()
        self.check(self.api.MsiDatabaseOpenViewW(self.handle, query, ctypes.byref(view)))
        result = []
        try:
            self.check(self.api.MsiViewExecute(view, 0))
            while True:
                record = ctypes.c_uint()
                code = self.api.MsiViewFetch(view, ctypes.byref(record))
                if code == 259:  # ERROR_NO_MORE_ITEMS
                    break
                self.check(code)
                try:
                    row = {}
                    for index, name in enumerate(columns, 1):
                        size = ctypes.c_uint()
                        code = self.api.MsiRecordGetStringW(record, index, None, ctypes.byref(size))
                        assert code in (0, 234), code
                        buffer = ctypes.create_unicode_buffer(size.value + 1)
                        size.value += 1
                        self.check(self.api.MsiRecordGetStringW(record, index, buffer, ctypes.byref(size)))
                        row[name] = buffer.value
                    result.append(row)
                finally:
                    self.api.MsiCloseHandle(record)
        finally:
            self.api.MsiViewClose(view)
            self.api.MsiCloseHandle(view)
        return result

    def template(self):
        summary = ctypes.c_uint()
        self.check(self.api.MsiGetSummaryInformationW(self.handle, None, 0, ctypes.byref(summary)))
        try:
            kind, number, stamp, size = ctypes.c_uint(), ctypes.c_int(), wintypes.FILETIME(), ctypes.c_uint()
            code = self.api.MsiSummaryInfoGetPropertyW(summary, 7, ctypes.byref(kind), ctypes.byref(number),
                                                    ctypes.byref(stamp), None, ctypes.byref(size))
            assert code in (0, 234), code
            buffer = ctypes.create_unicode_buffer(size.value + 1)
            size.value += 1
            self.check(self.api.MsiSummaryInfoGetPropertyW(summary, 7, ctypes.byref(kind), ctypes.byref(number),
                                                         ctypes.byref(stamp), buffer, ctypes.byref(size)))
            return buffer.value
        finally:
            self.api.MsiCloseHandle(summary)

    def close(self):
        self.api.MsiCloseHandle(self.handle)


def contained(path, parent):
    path = path.resolve()
    assert path.is_relative_to(parent.resolve()), f'Path outside owned directory: {path}'
    return path


def evidence_prefix(value):
    if not re.fullmatch(r'v7[45]-(x64|arm64)-[a-z0-9-]+', value):
        raise argparse.ArgumentTypeError('Use a fresh v74-* or v75-* architecture-prefixed name')
    return value


def tool(command, log, cwd, env=None):
    with log.open('xb') as output:
        result = subprocess.run([str(item) for item in command], cwd=cwd, env=env,
                                stdout=output, stderr=subprocess.STDOUT, check=False)
    assert result.returncode == 0, f'Inspection tool failed ({result.returncode}): {log}'


def inspect(args):
    assert os.name == 'nt', 'Windows read-only MSI query APIs are required'
    root = Path(__file__).resolve().parent.parent
    target_root = root/'src-tauri/target'
    folder = root/'progress/v2/M12'
    assert re.fullmatch(r'v7[45]-(x64|arm64)-[a-z0-9-]+', args.prefix)
    output = folder/(args.prefix+'.json')
    assert not output.exists() and not output.with_name(args.prefix+'-failure.json').exists(), 'Use a fresh evidence prefix'
    owned = root/'.tools'/(args.prefix+'-'+str(uuid.uuid4()))
    owned.mkdir()
    args.owned_inspection_directory = str(owned)
    args.inspection_stage = 'preflight'
    machine = 0xAA64 if args.target.startswith('aarch64') else 0x8664
    paths = {name: contained(root/getattr(args, name), target_root) for name in ['app', 'msi', 'nsis', 'nsis_script']}
    assert all(path.is_file() for path in paths.values()), paths
    before = {name: digest(path) for name, path in paths.items()}
    config = json.loads((root/'src-tauri/tauri.conf.json').read_text(encoding='utf-8'))
    assert config['bundle']['createUpdaterArtifacts'] is False
    assert config['plugins']['deep-link']['desktop']['schemes'] == ['nabbit']
    assert config['bundle']['externalBin'] == ['binaries/yt-dlp', 'binaries/ffmpeg', 'binaries/deno']
    assert not config['bundle']['windows'].get('certificateThumbprint')
    assert not config['bundle']['windows'].get('signCommand')
    inputs = json.loads((root/args.inputs).read_text(encoding='utf-8'))
    for item in inputs['applicationSources']:
        assert digest(root/item['path']) == item['workingSha256'], item['path']
    sidecars = [item for item in inputs['sidecars'] if item['target'] == args.target]
    assert len(sidecars) == 3
    expected = {'nabbit.exe': {'source': paths['app'], 'sha256': before['app'], 'pe': True}}
    for item in sidecars:
        source = root/item['path']
        assert digest(source) == item['sha256'], source
        expected[item['name']+'.exe'] = {'source': source, 'sha256': item['sha256'], 'pe': True}
    for relative in config['bundle']['resources']:
        source = (root/'src-tauri'/relative).resolve()
        assert source.is_relative_to(root)
        resources = sorted(source.rglob('*')) if source.is_dir() else [source]
        for resource in resources:
            if resource.is_file():
                assert resource.name.lower() not in expected, resource
                expected[resource.name.lower()] = {'source': resource, 'sha256': digest(resource), 'pe': False}
    assert pe(paths['app']) == {'machine': machine, 'optionalHeaderMagic': 0x20B}
    assert pe(paths['nsis'])['machine'] == 0x14C, 'NSIS uses an x86 installer stub for both targets'
    tools = {'7zip': Path(os.environ['ProgramFiles'])/'7-Zip/7z.exe',
             'dark': Path(os.environ['LOCALAPPDATA'])/'tauri/WixTools314/dark.exe'}
    assert all(path.is_file() for path in tools.values()), tools
    msi_payload, nsis_payload = owned/'msi-payload', owned/'nsis-payload'
    msi_payload.mkdir()
    nsis_payload.mkdir()
    decompiled = owned/'package.wxs'
    dark_log, nsis_log = owned/'dark.log', owned/'7zip.log'
    wix_temp = owned/'wix-temp'
    wix_temp.mkdir()
    args.inspection_stage = 'static extraction'
    tool([tools['dark'], '-nologo', '-x', msi_payload, '-o', decompiled, paths['msi']],
         dark_log, root, {**os.environ, 'WIX_TEMP': str(wix_temp)})
    tool([tools['7zip'], 'x', '-y', '-o'+str(nsis_payload), paths['nsis']], nsis_log, root)
    database = MsiDatabase(paths['msi'])
    args.inspection_stage = 'read-only MSI tables'
    try:
        tables = {table: database.rows(table, columns) for table, columns in {
            'Property': ['Property', 'Value'], 'File': ['File', 'Component_', 'FileName', 'FileSize'],
            'Registry': ['Registry', 'Root', 'Key', 'Name', 'Value', 'Component_'],
            'CustomAction': ['Action', 'Type', 'Source', 'Target'],
            'InstallExecuteSequence': ['Action', 'Condition', 'Sequence'],
            'Component': ['Component', 'Directory_', 'Attributes'],
        }.items()}
        template = database.template()
    finally:
        database.close()
    assert template.split(';')[0].lower() == ('arm64' if machine == 0xAA64 else 'x64'), template
    properties = {row['Property']: row['Value'] for row in tables['Property']}
    assert properties['ProductName'] == config['productName']
    assert properties['ProductVersion'] == config['version']
    namespace = {'w': 'http://schemas.microsoft.com/wix/2006/wi'}
    xml_files = {element.attrib['Id']: element.attrib for element in ET.parse(decompiled).findall('.//w:File', namespace)}
    payloads = []
    app_id = None
    app_normalization = None
    msi_app = None
    args.inspection_stage = 'payload identity'
    for name, item in expected.items():
        rows = [row for row in tables['File'] if row['FileName'].split('|')[-1].lower() == name]
        assert len(rows) == 1, (name, rows)
        row = rows[0]
        msi_file = Path(xml_files[row['File']]['Source'])
        if not msi_file.is_absolute():
            msi_file = decompiled.parent/msi_file
        msi_file = contained(msi_file, owned)
        nsis_files = [path for path in nsis_payload.rglob('*') if path.is_file() and path.name.lower() == name]
        assert len(nsis_files) == 1, (name, nsis_files)
        nsis_file = contained(nsis_files[0], owned)
        msi_sha, nsis_sha = digest(msi_file), digest(nsis_file)
        if name == 'nabbit.exe':
            app_normalization = app_variants(msi_file.read_bytes(), nsis_file.read_bytes(), paths['app'].read_bytes())
            msi_app = msi_file
        else:
            assert msi_sha == nsis_sha == item['sha256'], name
        assert int(row['FileSize']) == msi_file.stat().st_size == nsis_file.stat().st_size
        if item['pe']:
            assert pe(msi_file) == pe(nsis_file) == {'machine': machine, 'optionalHeaderMagic': 0x20B}, name
        if name == 'nabbit.exe':
            app_id = row['File']
        payloads.append({'name': name, 'source': item['source'].relative_to(root).as_posix(),
                         'sourceSha256': item['sha256'], 'msiSha256': msi_sha, 'nsisSha256': nsis_sha,
                         'bytes': msi_file.stat().st_size,
                         'msiFileId': row['File'], 'nsisPath': nsis_file.relative_to(nsis_payload).as_posix(),
                         'machine': machine if item['pe'] else None})
    args.inspection_stage = 'deep-link and uninstall metadata'
    registry = [row for row in tables['Registry'] if re.search(r'(^|\\)nabbit($|\\)', row['Key'], re.I)]
    protocols = [row for row in registry if row['Name'] == 'URL Protocol']
    commands = [row for row in registry if row['Key'].lower().endswith('nabbit\\shell\\open\\command')]
    assert len(protocols) == len(commands) == 1, registry
    assert msi_uri_command(commands[0]['Value'], app_id), commands
    action = [row for row in tables['CustomAction'] if row['Action'] == 'NabbitRemoveUserContext']
    schedule = [row for row in tables['InstallExecuteSequence'] if row['Action'] == 'NabbitRemoveUserContext']
    remove = next(row for row in tables['InstallExecuteSequence'] if row['Action'] == 'RemoveFiles')
    assert len(action) == len(schedule) == 1
    assert action[0]['Type'] == '18' and action[0]['Source'] == app_id and action[0]['Target'] == '--unregister-context'
    assert schedule[0]['Condition'] == 'Installed AND REMOVE="ALL" AND NOT UPGRADINGPRODUCTCODE'
    assert int(schedule[0]['Sequence']) < int(remove['Sequence'])
    nsis_source = paths['nsis_script'].read_text(encoding='utf-8-sig')
    hook = (root/'src-tauri'/config['bundle']['windows']['nsis']['installerHooks']).resolve()
    assert f'!include "{hook}"' in nsis_source
    assert '!insertmacro NSIS_HOOK_PREUNINSTALL' in nsis_source
    assert '!define MAINBINARYNAME "nabbit"' in nsis_source
    assert re.search(r'WriteRegStr\s+SHCTX\s+"Software\\Classes\\nabbit"\s+"URL Protocol"', nsis_source)
    nsis_commands = [line for line in nsis_source.splitlines() if line.lstrip().startswith('WriteRegStr ')
                     and '"Software\\Classes\\nabbit\\shell\\open\\command"' in line]
    assert len(nsis_commands) == 1
    assert r'"$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""' in nsis_commands[0]
    args.inspection_stage = 'read-only signatures'
    signature_env = {**os.environ, 'NABBIT_PACKAGE_AUDIT_PATHS': json.dumps([*[str(paths[name]) for name in ['app', 'msi', 'nsis']], str(msi_app)])}
    signature_command = "$paths=ConvertFrom-Json $env:NABBIT_PACKAGE_AUDIT_PATHS; @($paths|ForEach-Object {$s=Get-AuthenticodeSignature -LiteralPath $_; @{path=$_; status=$s.Status.ToString(); signerCertificatePresent=($null -ne $s.SignerCertificate)}})|ConvertTo-Json -Depth 4"
    signatures = json.loads(subprocess.check_output(['pwsh', '-NoProfile', '-NonInteractive', '-Command', signature_command], env=signature_env).decode('utf-8-sig'))
    assert len(signatures) == 4 and all(row['status'] == 'NotSigned' and not row['signerCertificatePresent'] for row in signatures), signatures
    assert {name: digest(path) for name, path in paths.items()} == before, 'Inspection modified an input artifact'
    previous_runtime = json.loads((folder/'v73-release-build-g.json').read_text(encoding='utf-8'))['sha256']
    return {'recordedAtUtc': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'passed': True,
            'target': args.target, 'machine': machine, 'inputs': args.inputs,
            'artifacts': {name: {'path': path.relative_to(root).as_posix(), 'bytes': path.stat().st_size, 'sha256': before[name]} for name, path in paths.items()},
            'payloads': payloads, 'msiTemplate': template, 'msiTables': tables,
            'appVariantNormalization': app_normalization,
            'matchesV73UnpatchedRuntime': app_normalization['normalizedSha256'] == previous_runtime if machine == 0x8664 else None,
            'verifierSha256': digest(Path(__file__).resolve()),
            'deepLink': {'scheme': 'nabbit', 'msiRegistry': registry, 'nsisCompiledSourceVerified': True,
                         'nsisCommand': nsis_commands[0].strip()},
            'cleanup': {'action': action, 'sequence': schedule, 'removeFilesSequence': remove},
            'signatures': signatures, 'tools': {name: {'path': str(path), 'sha256': digest(path)} for name, path in tools.items()},
            'inspectionLogs': [{'path': str(path), 'sha256': digest(path)} for path in [dark_log, nsis_log]],
            'ownedInspectionDirectory': str(owned), 'installerOrPayloadExecuted': False,
            'installationOrRegistrationPerformed': False, 'elevationRequested': False,
            'scope': 'Read-only Windows Installer database queries, WiX decompilation/cab extraction, 7-Zip NSIS extraction and Authenticode reads. No msiexec, installer, uninstaller, app or sidecar payload is executed.'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--target', required=True, choices=['x86_64-pc-windows-msvc', 'aarch64-pc-windows-msvc'])
    for name in ['app', 'msi', 'nsis', 'nsis-script']:
        parser.add_argument('--'+name, required=True)
    parser.add_argument('--prefix', required=True, type=evidence_prefix)
    parser.add_argument('--inputs', default='progress/v2/M12/v74-build-inputs-a.json')
    args = parser.parse_args()
    try:
        report = inspect(args)
    except Exception as error:
        failure = Path(__file__).resolve().parent.parent/'progress/v2/M12'/(args.prefix+'-failure.json')
        if not failure.exists() and not failure.with_name(args.prefix+'.json').exists():
            detail = {'passed': False, 'target': args.target, 'stage': getattr(args, 'inspection_stage', 'preflight'),
                      'error': str(error), 'ownedInspectionDirectory': getattr(args, 'owned_inspection_directory', None),
                      'verifierSha256': digest(Path(__file__).resolve()), 'installerOrPayloadExecuted': False}
            with failure.open('x', encoding='utf-8', newline='\n') as output:
                json.dump(detail, output, indent=2)
                output.write('\n')
        raise
    destination = Path(__file__).resolve().parent.parent/'progress/v2/M12'/(args.prefix+'.json')
    with destination.open('x', encoding='utf-8', newline='\n') as output:
        json.dump(report, output, indent=2)
        output.write('\n')
    print(json.dumps({'passed': True, 'target': args.target, 'payloads': len(report['payloads']),
                      'msiTemplate': report['msiTemplate'], 'unsignedInstallers': 2, 'unsignedAppVariants': 2,
                      'installerExecuted': False}))


if __name__ == '__main__':
    main()
