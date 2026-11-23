from __future__ import annotations

import hashlib
import json
from pathlib import Path
import re
import shutil
import sqlite3
import sys

BUNDLE = re.compile(r"^[\w.-]+-[A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+$")
REVISION = re.compile(r"^[0-9a-f]{40}$")
BACKEND = re.compile(r"^(folio-workspace|folio-app-[0-9a-f]{12})$")


def schema(db):
    return db.execute(
        "SELECT type, name, tbl_name, sql FROM sqlite_schema "
        "WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*' ORDER BY rowid"
    ).fetchall()


def snapshot(database, output):
    with sqlite3.connect(database.as_uri() + "?mode=ro", uri=True) as connection:
        output.write_text(json.dumps(schema(connection)), encoding="utf-8")


def plan_schema(before, database, output):
    original = json.loads(before.read_text(encoding="utf-8"))
    with sqlite3.connect(database.as_uri() + "?mode=ro", uri=True) as connection:
        updated = [list(row) for row in schema(connection)]
    unchanged = {tuple(row) for row in original}
    if not unchanged <= {tuple(row) for row in updated}:
        raise ValueError("SQLite migration alters an existing object. Schedule a maintenance release.")
    added = [row for row in updated if tuple(row) not in unchanged]
    tables = {name for kind, name, table, ddl in added if kind == "table"}
    for kind, name, table, ddl in added:
        if kind not in {"table", "index"} or table not in tables:
            raise ValueError(f"SQLite migration cannot overlap the live release: {kind} {name}")
    output.write_text(json.dumps({"before": original, "added": added}), encoding="utf-8")
    print(f"Schema supports overlapping versions ({len(added)} additive statements).")


def apply_schema(database, plan):
    transitions = json.loads(plan.read_text(encoding="utf-8"))
    with sqlite3.connect(database.as_uri() + "?mode=rw", uri=True, timeout=8) as connection:
        connection.execute("BEGIN IMMEDIATE")
        original = [list(row) for row in schema(connection)]
        if original != transitions["before"]:
            raise ValueError("Live schema changed since the candidate was checked")
        for _, _, _, ddl in transitions["added"]:
            connection.execute(ddl)
        expected = {tuple(row) for row in original + transitions["added"]}
        if set(schema(connection)) != expected:
            raise ValueError("Unexpected SQLite schema after staging additive changes")
    print("Live SQLite schema verified.")


def fingerprint(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").digest()


def publish_assets(source, public):
    assets = public / "assets"
    assets.mkdir(parents=True, exist_ok=True, mode=0o755)
    names = []
    for file in sorted(source.iterdir()):
        if file.is_symlink() or not file.is_file() or not BUNDLE.fullmatch(file.name):
            continue
        destination = assets / file.name
        if destination.exists():
            if fingerprint(file) != fingerprint(destination):
                raise ValueError(f"Asset name collision: {file.name}")
        else:
            temporary = destination.with_name("." + destination.name + ".tmp")
            shutil.copyfile(file, temporary)
            temporary.chmod(0o644)
            temporary.replace(destination)
        names.append(file.name)
    if not any(name.endswith(".js") for name in names):
        raise ValueError("The release did not contain a versioned JavaScript bundle")
    print("\n".join(names))


def retain_assets(public, current, previous):
    keep = set(current.read_text(encoding="utf-8").splitlines())
    keep.update(previous.read_text(encoding="utf-8").splitlines())
    if not keep or not all(BUNDLE.fullmatch(name) for name in keep):
        raise ValueError("Invalid Folio bundle retention manifest")
    for file in (public / "assets").iterdir():
        if file.is_file() and not file.is_symlink() and BUNDLE.fullmatch(file.name) and file.name not in keep:
            file.unlink()


def render(backend, revision):
    if not BACKEND.fullmatch(backend) or not REVISION.fullmatch(revision):
        raise ValueError("Invalid Folio backend or source revision")
    print(f"""{{
    admin localhost:2019
    auto_https off
}}

:3000 {{
    header X-Folio-Release {revision}
    root * /srv/folio-assets
    @retained {{
        path /assets/*
        file {{path}}
    }}
    handle @retained {{
        file_server
    }}
    handle {{
        reverse_proxy {backend}:3000 {{
            header_up X-Forwarded-Proto {{http.request.header.X-Forwarded-Proto}}
            header_up X-Forwarded-Host {{http.request.header.X-Forwarded-Host}}
            header_up X-Forwarded-For {{http.request.header.X-Forwarded-For}}
            stream_close_delay 12s
        }}
    }}
}}
""")


if __name__ == "__main__":
    mode, *args = sys.argv[1:]
    if mode == "render":
        render(*args)
    else:
        {
            "snapshot": snapshot,
            "plan": plan_schema,
            "apply": apply_schema,
            "assets": publish_assets,
            "retain-assets": retain_assets,
        }[mode](*map(Path, args))
