
import json
import re
from pathlib import Path

# Google Fonts repository
SOURCE = Path.home() / "Downloads" / "fonts-main" / "fonts-main" / "ofl"

# FreePDFKit project output
OUTPUT = Path(__file__).resolve().parent.parent / "src" / "data" / "google-fonts.json"


def get_value(block, key):
    match = re.search(
        rf'^\s*{re.escape(key)}:\s*"([^"]*)"',
        block,
        re.MULTILINE,
    )
    return match.group(1) if match else None


def get_number(block, key):
    match = re.search(
        rf'^\s*{re.escape(key)}:\s*([0-9.]+)',
        block,
        re.MULTILINE,
    )
    return float(match.group(1)) if match else None


def get_blocks(content, name):
    pattern = re.compile(rf'\b{name}\s*\{{')
    results = []

    for match in pattern.finditer(content):
        start = match.end()
        depth = 1
        position = start

        while position < len(content) and depth:
            if content[position] == "{":
                depth += 1
            elif content[position] == "}":
                depth -= 1
            position += 1

        if depth == 0:
            results.append(content[start:position - 1])

    return results


def build_catalog():
    catalog = []

    for metadata_file in SOURCE.glob("*/METADATA.pb"):
        content = metadata_file.read_text(encoding="utf-8")
        family = {
            "family": get_value(content, "name"),
            "folder": metadata_file.parent.name,
            "designer": get_value(content, "designer"),
            "license": get_value(content, "license"),
            "category": get_value(content, "category"),
            "dateAdded": get_value(content, "date_added"),
            "fonts": [],
            "axes": [],
            "subsets": re.findall(
                r'^\s*subsets:\s*"([^"]+)"',
                content,
                re.MULTILINE,
            ),
        }

        for block in get_blocks(content, "fonts"):
            family["fonts"].append({
                "name": get_value(block, "name"),
                "style": get_value(block, "style"),
                "weight": get_number(block, "weight"),
                "filename": get_value(block, "filename"),
                "postScriptName": get_value(block, "post_script_name"),
                "fullName": get_value(block, "full_name"),
            })

        for block in get_blocks(content, "axes"):
            family["axes"].append({
                "tag": get_value(block, "tag"),
                "min": get_number(block, "min_value"),
                "max": get_number(block, "max_value"),
            })

        if family["family"]:
            catalog.append(family)

    catalog.sort(key=lambda item: item["family"].lower())

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(
        json.dumps(catalog, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    print(f"Font families processed: {len(catalog)}")
    print(f"Catalogue saved to: {OUTPUT}")


if __name__ == "__main__":
    build_catalog()
