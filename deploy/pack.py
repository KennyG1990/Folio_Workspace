#!/usr/bin/env python3
from pathlib import Path, PurePosixPath
import shutil
import sys
import tarfile

ROOT_FILES = {
    "bun.lock", "firebase-applet-config.json", "index.html", "metadata.json",
    "package.json", "prisma/schema.prisma", "server.ts", "tsconfig.json", "vite.config.ts",
}

def is_application_file(name):
    path = PurePosixPath(name)
    return (
        not path.is_absolute()
        and ".." not in path.parts
        and len(path.parts) > 0
        and not any(part.startswith(".") or part == "node_modules" for part in path.parts)
        and (name in ROOT_FILES or path.parts[0] in {"src", "public"})
    )

def verify_required(paths):
    missing = ROOT_FILES - paths
    if missing:
        raise ValueError(f"Missing application files: {sorted(missing)}")

def pack(source, output):
    with tarfile.open(output, "w:gz") as archive:
        added = set()
        for path in sorted(source.iterdir()):
            candidates = path.rglob("*") if path.name in {"public", "prisma", "src"} else (path,)
            for file in candidates:
                name = file.relative_to(source).as_posix()
                if not is_application_file(name) or file.is_dir():
                    continue
                if file.is_symlink():
                    raise ValueError(f"Unexpected symlink: {name}")
                archive.add(file, arcname=name, recursive=False)
                added.add(name)
        verify_required(added)

def unpack(source, target):
    target.mkdir(exist_ok=False)
    with tarfile.open(source, "r:*") as archive:
        added = set()
        for entry in archive:
            if entry.isdir():
                continue
            if not entry.isfile() or not is_application_file(entry.name) or entry.name in added:
                raise ValueError(f"Unexpected release entry: {entry.name}")
            path = target.joinpath(*PurePosixPath(entry.name).parts)
            path.parent.mkdir(parents=True, exist_ok=True)
            with archive.extractfile(entry) as source_file, path.open("xb") as destination:
                shutil.copyfileobj(source_file, destination)
            added.add(entry.name)
        verify_required(added)

if __name__ == "__main__":
    command, source, destination = sys.argv[1:]
    {"pack": pack, "unpack": unpack}[command](Path(source), Path(destination))
