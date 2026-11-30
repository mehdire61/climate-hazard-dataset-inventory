"""Verify every file in a git archive ZIP against the requested inventory commit."""
import argparse
import hashlib
from pathlib import Path
import subprocess
import zipfile

ROOT = Path(__file__).resolve().parents[1]


def verify(archive, revision, root=ROOT):
    def git(*args):
        return subprocess.check_output(["git", *args], cwd=root)

    commit = git("rev-parse", "--verify", "--end-of-options", revision + "^{commit}").decode().strip()
    expected = {}
    for record in git("ls-tree", "-r", "-z", commit).split(b"\0"):
        if record:
            metadata, name = record.split(b"\t", 1)
            expected[name.decode("utf-8")] = metadata.split()[2].decode()
    algorithm = git("rev-parse", "--show-object-format").decode().strip()

    with zipfile.ZipFile(archive) as bundle:
        if bundle.comment != commit.encode():
            raise ValueError(f"The ZIP commit does not match {commit}")
        files = [member for member in bundle.infolist() if not member.is_dir()]
        names = {member.filename for member in files}
        # git archive can put the entire tree under one named directory.
        prefix = ""
        if "index.html" not in names and files:
            directory = files[0].filename.partition("/")[0]
            if directory not in ("", ".", "..") and "\\" not in directory and ":" not in directory:
                prefix = directory + "/"
        if len(files) != len(expected) or names != {prefix + name for name in expected}:
            raise ValueError("The ZIP file list differs from the Git tree")

        for member in files:
            name = member.filename.removeprefix(prefix)
            blob = hashlib.new(algorithm, f"blob {member.file_size}\0".encode("ascii"))
            with bundle.open(member) as stream:
                for block in iter(lambda: stream.read(1024 * 1024), b""):
                    blob.update(block)
            if blob.hexdigest() != expected[name]:
                raise ValueError(f"File differs from the Git tree: {name}")
    return commit, len(files)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("revision", nargs="?", default="HEAD", help="Expected Git revision (default: HEAD)")
    args = parser.parse_args()
    try:
        commit, count = verify(args.archive, args.revision)
    except (ValueError, zipfile.BadZipFile) as error:
        parser.exit(1, f"{error}\n")
    print(f"Verified {count} files against {commit}")
