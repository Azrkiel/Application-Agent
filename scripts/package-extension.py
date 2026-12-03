"""Write a deterministic unpacked-Chrome distribution ZIP from the WXT build."""
import argparse
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / "apps/extension/.output/chrome-mv3"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", nargs="?", type=Path, default=ROOT / "dist/application-agent-chrome.zip")
    output = parser.parse_args().output.resolve()
    manifest = BUILD / "manifest.json"
    if not manifest.is_file() or json.loads(manifest.read_text())["manifest_version"] != 3:
        parser.error("Run pnpm build before packaging.")
    if output.is_relative_to(BUILD):
        parser.error("Write the ZIP outside the extension build.")
    output.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(output, "w", compression=ZIP_DEFLATED, compresslevel=9) as archive:
        for path in sorted(BUILD.rglob("*")):
            if not path.is_file():
                continue
            entry = ZipInfo(path.relative_to(BUILD).as_posix(), date_time=(1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, path.read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=9)
    with ZipFile(output) as archive:
        if archive.testzip() is not None or "manifest.json" not in archive.namelist():
            raise SystemExit("The packaged extension failed archive verification.")
    print(output)


if __name__ == "__main__":
    main()
