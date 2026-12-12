from typing import List
from app.skills.models import SkillDefinition

def format_skills_for_prompt(skills: List[SkillDefinition]) -> str:
    """
    Formats one or more active skill definitions into a clean, injection-safe
    XML block to be included in the system prompt.
    If no skills are provided, returns an empty string (zero context bloat).
    """
    if not skills:
        return ""

    skill_blocks = []
    for skill in skills:
        skill_blocks.append(
            f"### Active Skill Workflow: {skill.name}\n"
            f"> Description: {skill.description}\n\n"
            f"{skill.content}"
        )

    joined = "\n\n---\n\n".join(skill_blocks)
    return f"""<active_workflow_skills>
The following specialized workflow skill(s) are active for this task. Strictly adhere to their methodology, checklists, and constraints:

{joined}
</active_workflow_skills>"""

