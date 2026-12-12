import os
import json
from pathlib import Path
from typing import List, Dict, Optional, Tuple
from app.skills.models import SkillDefinition, SkillMatchResult
from app.skills.parser import parse_skill_markdown
from app.skills.matcher import SkillMatcher

def get_default_skills_dir() -> Path:
    """
    Returns the resolved Path to the skills catalog directory.
    Checks environment variable AGENT_BRAIN_SKILLS_DIR first,
    then looks for ../../skills from this file.
    """
    env_dir = os.environ.get("AGENT_BRAIN_SKILLS_DIR")
    if env_dir and os.path.exists(env_dir):
        return Path(env_dir).resolve()

    # app/skills/registry.py -> app/skills -> app -> agent-brain -> skills
    candidate = Path(__file__).parent.parent.parent / "skills"
    if candidate.exists():
        return candidate.resolve()

    # Fallback to current working directory / skills
    cwd_candidate = Path(os.getcwd()) / "skills"
    if cwd_candidate.exists():
        return cwd_candidate.resolve()

    return candidate.resolve()

class SkillsRegistry:
    """
    Manages loading, indexing, caching, and matching of agent skills.
    Fully extensible: adding a skill requires ONLY adding a markdown document
    and an entry in manifest.json. Zero Python code modifications needed.
    """

    def __init__(self, skills_dir: Optional[Path] = None):
        self.skills_dir = skills_dir or get_default_skills_dir()
        self._skills: Dict[str, SkillDefinition] = {}
        self._manifest_version: str = "1.0.0"
        self._matcher = SkillMatcher(match_threshold=5.0)
        self.load()

    def load(self) -> None:
        """
        Loads all skills defined in the manifest.json file inside skills_dir.
        """
        self._skills.clear()
        manifest_path = self.skills_dir / "manifest.json"

        if not manifest_path.exists():
            return

        try:
            with open(manifest_path, "r", encoding="utf-8") as f:
                manifest_data = json.load(f)
        except Exception as e:
            print(f"[SkillsRegistry] Failed to read manifest at {manifest_path}: {e}")
            return

        self._manifest_version = manifest_data.get("version", "1.0.0")
        skill_entries = manifest_data.get("skills", [])

        for entry in skill_entries:
            name = entry.get("name")
            rel_path = entry.get("path")
            if not name or not rel_path:
                continue

            file_path = self.skills_dir / rel_path
            if not file_path.exists():
                print(f"[SkillsRegistry] Skill file not found: {file_path}")
                continue

            try:
                with open(file_path, "r", encoding="utf-8") as sf:
                    file_text = sf.read()

                frontmatter, content = parse_skill_markdown(file_text)

                # Merge triggers from manifest entry and document frontmatter
                manifest_triggers = entry.get("triggers", [])
                combined_triggers = list(dict.fromkeys(manifest_triggers + frontmatter.triggers))

                description = frontmatter.description or entry.get("description", "")
                category = frontmatter.category or entry.get("category", "general")
                version = frontmatter.version or entry.get("version", "1.0.0")
                allowed_roles = frontmatter.allowed_roles or entry.get("allowed_roles", ["*"])

                skill_def = SkillDefinition(
                    name=frontmatter.name or name,
                    description=description,
                    triggers=combined_triggers,
                    content=content,
                    path=str(file_path),
                    category=category,
                    version=version,
                    allowed_roles=allowed_roles,
                    metadata=frontmatter.extra
                )
                self._skills[skill_def.name] = skill_def

            except Exception as e:
                print(f"[SkillsRegistry] Failed to load skill '{name}' from {file_path}: {e}")

    def reload(self) -> None:
        """Hot-reloads all skills from disk without server restart."""
        self.load()

    def get_skill(self, name: str) -> Optional[SkillDefinition]:
        """Retrieves a single skill by exact name."""
        return self._skills.get(name)

    def get_skills_by_name(self, names: List[str]) -> List[SkillDefinition]:
        """Retrieves multiple skills by name, filtering out unknown names."""
        found = []
        for n in names:
            s = self.get_skill(n)
            if s:
                found.append(s)
        return found

    def list_skills(self) -> List[SkillDefinition]:
        """Returns all loaded skills."""
        return list(self._skills.values())

    def match_skills(
        self,
        task: str,
        context: Optional[str] = None,
        role: Optional[str] = None,
        max_skills: int = 2
    ) -> List[Tuple[SkillDefinition, SkillMatchResult]]:
        """
        Matches and ranks candidate skills against the input task and context.
        """
        all_skills = list(self._skills.values())
        return self._matcher.match(
            skills=all_skills,
            task=task,
            context=context,
            role=role,
            max_skills=max_skills
        )

# Global singleton instance for application use
skills_registry = SkillsRegistry()

