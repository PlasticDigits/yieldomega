# SPDX-License-Identifier: AGPL-3.0-only
"""Restore Yieldomega's public frontend media from a pinned source archive."""

import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import tarfile
from tempfile import NamedTemporaryFile, TemporaryDirectory


REVISION = "250da47bdfdefbc653414274753871db6d70d9f3"
ARCHIVE_SHA256 = "6fcc4d926afd7f120e9973575448d1d2e728f9c4d6f4d55ee4f8e861b104bfda"
ARCHIVE_URL = (
    "https://gitlab.com/api/v4/projects/PlasticDigits%2Fyieldomega/"
    f"repository/archive.tar.gz?sha={REVISION}&path=frontend%2Fpublic"
)
ARCHIVE_ROOT = PurePosixPath(f"yieldomega-{REVISION}-{REVISION}-frontend-public/frontend/public")
FRONTEND = Path(__file__).resolve().parents[1] / "frontend"
PUBLIC = FRONTEND / "public"
INDEX = FRONTEND / ".media-files.json"
LOCAL_ART = {"gen_social", "motion", "post-worldbuilding-may14", "posts", "timecurve-launch-brief"}


def runtime_media(path):
    if path.is_absolute() or ".." in path.parts or not path.parts:
        return False
    if path.as_posix() in {"sir.png", "sirdoub.png"}:
        return True
    if len(path.parts) < 2:
        return False
    if path.parts[0] == "art":
        return path.parts[1] not in LOCAL_ART and path.suffix in {".png", ".jpg", ".jpeg", ".webp"}
    return path.parts[0] == "music" and path.suffix == ".mp3"


def current():
    try:
        index = json.loads(INDEX.read_text())
        return index["archive"] == ARCHIVE_SHA256 and index["files"] and all(
            runtime_media(PurePosixPath(name)) and (PUBLIC / name).is_file() for name in index["files"]
        )
    except (OSError, ValueError, TypeError, KeyError):
        return False


def install_member(bundle, member, relative):
    target = PUBLIC / relative
    if target.is_file():
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=target.parent) as temporary, bundle.extractfile(member) as source:
        shutil.copyfileobj(source, temporary)
        temporary.flush()
        os.chmod(temporary.name, 0o644)
        try:
            os.link(temporary.name, target)
        except FileExistsError:
            if not target.is_file():
                raise


def sync():
    if current():
        return
    with TemporaryDirectory(prefix="yieldomega-media-") as scratch:
        local = os.environ.get("YIELDOMEGA_MEDIA_ARCHIVE")
        archive = Path(local) if local else Path(scratch) / "public.tar.gz"
        if not local:
            subprocess.run(
                ["curl", "--fail", "--silent", "--show-error", "--location", "--proto", "=https",
                 "--connect-timeout", "10", "--max-time", "90", "--output", str(archive), ARCHIVE_URL],
                check=True, timeout=95,
            )
        with archive.open("rb") as contents:
            if hashlib.file_digest(contents, "sha256").hexdigest() != ARCHIVE_SHA256:
                raise SystemExit("Yieldomega media archive checksum mismatch")
        files = []
        with tarfile.open(archive, mode="r|gz") as bundle:
            for member in bundle:
                path = PurePosixPath(member.name)
                if not member.isfile() or not path.is_relative_to(ARCHIVE_ROOT):
                    continue
                relative = path.relative_to(ARCHIVE_ROOT)
                if runtime_media(relative):
                    install_member(bundle, member, relative)
                    files.append(relative.as_posix())
        if not files:
            raise SystemExit("Yieldomega media archive contains no runtime media")
        with NamedTemporaryFile(mode="w", dir=FRONTEND, delete=False) as temporary:
            try:
                json.dump({"archive": ARCHIVE_SHA256, "files": files}, temporary)
                temporary.flush()
                os.replace(temporary.name, INDEX)
            finally:
                Path(temporary.name).unlink(missing_ok=True)
    print(f"Ready: {len(files)} Yieldomega frontend media files")


if __name__ == "__main__":
    sync()
