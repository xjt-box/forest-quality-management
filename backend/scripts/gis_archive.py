#!/usr/bin/env python3
"""Safely list and extract GIS ZIP members using Python's standard library."""

from __future__ import annotations

import json
import os
import re
import stat
import sys
import zipfile
from pathlib import Path, PurePosixPath


DEFAULT_MAX_BYTES = 2 * 1024 * 1024 * 1024


class ArchiveError(Exception):
    pass


def max_uncompressed_bytes() -> int:
    try:
        return max(1, int(os.environ.get("FOREST_QUALITY_GIS_ARCHIVE_MAX_BYTES", DEFAULT_MAX_BYTES)))
    except ValueError:
        return DEFAULT_MAX_BYTES


def normalized_name(info: zipfile.ZipInfo) -> str:
    name = info.filename
    if not (info.flag_bits & 0x800):
        try:
            raw_name = name.encode("cp437")
            if not raw_name.isascii():
                legacy_name = raw_name.decode("gb18030")
                if any("\u3400" <= char <= "\u9fff" for char in legacy_name):
                    name = legacy_name
        except (UnicodeEncodeError, UnicodeDecodeError):
            pass

    name = name.replace("\\", "/")
    if not name or re.search(r"[\x00-\x1f\x7f]", name):
        raise ArchiveError("GIS 压缩包包含空名称或控制字符目录项，已拒绝解析。")
    if name.startswith("/") or re.match(r"^[A-Za-z]:/", name):
        raise ArchiveError("GIS 压缩包包含绝对路径目录项，已拒绝解析。")

    is_directory = info.is_dir() or name.endswith("/")
    parts = [part for part in name.split("/") if part not in ("", ".")]
    if not parts or any(part == ".." for part in parts):
        raise ArchiveError("GIS 压缩包包含目录穿越项，已拒绝解析。")

    mode = (info.external_attr >> 16) & 0xFFFF
    if stat.S_ISLNK(mode):
        raise ArchiveError("GIS 压缩包包含符号链接，已拒绝解析。")

    normalized = "/".join(parts)
    return normalized + ("/" if is_directory else "")


def indexed_members(archive: zipfile.ZipFile) -> dict[str, zipfile.ZipInfo]:
    members: dict[str, zipfile.ZipInfo] = {}
    total_size = 0
    for info in archive.infolist():
        name = normalized_name(info)
        key = name.rstrip("/")
        if key in members:
            raise ArchiveError(f"GIS 压缩包包含重复目录项：{key}。")
        members[key] = info
        if not info.is_dir():
            total_size += info.file_size
            if total_size > max_uncompressed_bytes():
                raise ArchiveError("GIS 压缩包解压后超过允许大小，请拆分文件后重新上传。")
    return members


def list_members(archive_path: Path) -> None:
    with zipfile.ZipFile(archive_path) as archive:
        members = indexed_members(archive)
        names = []
        for key, info in members.items():
            names.append(key + ("/" if info.is_dir() else ""))
        print(json.dumps(names, ensure_ascii=False))


def inspect_members(archive_path: Path) -> None:
    """Return stable member indexes so extraction does not depend on console encoding."""
    with zipfile.ZipFile(archive_path) as archive:
        indexed_members(archive)
        items = []
        for index, info in enumerate(archive.infolist()):
            name = normalized_name(info)
            items.append({"index": index, "name": name, "directory": info.is_dir() or name.endswith("/")})
        print(json.dumps(items, ensure_ascii=False))


def extract_members(archive_path: Path, extraction_root: Path, requested: list[str]) -> None:
    extraction_root.mkdir(parents=True, exist_ok=True)
    root = extraction_root.resolve()
    if extraction_root.is_symlink():
        raise ArchiveError("GIS 压缩包解压目录无效。")

    with zipfile.ZipFile(archive_path) as archive:
        members = indexed_members(archive)
        archive_items = archive.infolist()
        for requested_name in requested:
            info = None
            if requested_name.startswith("@index:"):
                try:
                    index = int(requested_name.removeprefix("@index:"))
                    info = archive_items[index]
                except (ValueError, IndexError):
                    raise ArchiveError(f"GIS 压缩包成员索引无效：{requested_name}。")
                normalized = normalized_name(info).rstrip("/")
                if members.get(normalized) is not info:
                    raise ArchiveError(f"GIS 压缩包成员索引不一致：{requested_name}。")
            else:
                normalized = requested_name.replace("\\", "/").rstrip("/")
                info = members.get(normalized)
            if info is None or info.is_dir():
                raise ArchiveError(f"GIS 压缩包缺少所需文件：{normalized}。")

            target = root.joinpath(*PurePosixPath(normalized).parts)
            resolved_target = target.resolve(strict=False)
            try:
                resolved_target.relative_to(root)
            except ValueError as exc:
                raise ArchiveError("GIS 压缩包目标路径无效，已拒绝解压。") from exc

            target.parent.mkdir(parents=True, exist_ok=True)
            parent = target.parent
            while parent != root:
                if parent.is_symlink():
                    raise ArchiveError("GIS 压缩包目标路径包含符号链接，已拒绝解压。")
                parent = parent.parent

            written = 0
            with archive.open(info) as source, target.open("xb") as destination:
                while chunk := source.read(1024 * 1024):
                    written += len(chunk)
                    if written > max_uncompressed_bytes():
                        raise ArchiveError("GIS 压缩包解压后超过允许大小，请拆分文件后重新上传。")
                    destination.write(chunk)
            if written != info.file_size:
                raise ArchiveError(f"GIS 压缩包中的文件大小校验失败：{normalized}。")

    print(json.dumps({"extracted": requested}, ensure_ascii=False))


def main() -> int:
    if sys.argv[1:] == ["--check"]:
        return 0
    if len(sys.argv) < 3:
        raise ArchiveError("GIS ZIP 工具参数不足。")

    action = sys.argv[1]
    archive_path = Path(sys.argv[2])
    if action == "list" and len(sys.argv) == 3:
        list_members(archive_path)
        return 0
    if action == "inspect" and len(sys.argv) == 3:
        inspect_members(archive_path)
        return 0
    if action == "extract" and len(sys.argv) >= 5:
        extract_members(archive_path, Path(sys.argv[3]), sys.argv[4:])
        return 0
    raise ArchiveError("GIS ZIP 工具收到不支持的操作。")


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ArchiveError, OSError, zipfile.BadZipFile, RuntimeError) as error:
        print(json.dumps({"error": str(error) or "GIS 压缩包无法读取。"}, ensure_ascii=False))
        sys.exit(2)
