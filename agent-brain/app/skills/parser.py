import re
from typing import Tuple, Dict, Any, List
import yaml
from app.skills.models import SkillFrontmatter

FRONTMATTER_REGEX = re.compile(r"^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$")

def parse_skill_markdown(text: str) -> Tuple[SkillFrontmatter, str]:
    """
    Parses a markdown document with YAML frontmatter.
    Returns a (SkillFrontmatter, content_markdown) tuple.
    """
    cleaned = text.strip()
    match = FRONTMATTER_REGEX.match(cleaned)
    if not match:
        raise ValueError("Skill document missing valid '---' YAML frontmatter delimiters at start of file.")

    raw_yaml, content = match.group(1), match.group(2)
    try:
        data = yaml.safe_load(raw_yaml) or {}
    except Exception as e:
        raise ValueError(f"Failed to parse YAML frontmatter: {str(e)}")

    if not isinstance(data, dict):
        raise ValueError("YAML frontmatter must evaluate to a dictionary.")

    name = data.get("name")
    if not name or not isinstance(name, str):
        raise ValueError("Skill frontmatter must define a non-empty 'name' field.")

    description = data.get("description", "")
    if not isinstance(description, str):
        description = str(description)

    raw_triggers = data.get("triggers", [])
    if isinstance(raw_triggers, str):
        triggers = [t.strip() for t in raw_triggers.split(",") if t.strip()]
    elif isinstance(raw_triggers, list):
        triggers = [str(t).strip() for t in raw_triggers if str(t).strip()]
    else:
        triggers = []

    allowed_roles = data.get("allowed_roles", ["*"])
    if isinstance(allowed_roles, str):
        allowed_roles = [r.strip() for r in allowed_roles.split(",") if r.strip()]
    elif not isinstance(allowed_roles, list):
        allowed_roles = ["*"]

    # Gather any extra fields
    known_keys = {"name", "description", "triggers", "category", "version", "allowed_roles"}
    extra = {k: v for k, v in data.items() if k not in known_keys}

    fm = SkillFrontmatter(
        name=name.strip(),
        description=description.strip(),
        triggers=triggers,
        category=str(data.get("category", "general")),
        version=str(data.get("version", "1.0.0")),
        allowed_roles=allowed_roles,
        extra=extra
    )

    return fm, content.strip()

