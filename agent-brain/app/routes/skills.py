from typing import List, Optional, Dict, Any
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field
from app.skills import skills_registry, SkillDefinition, SkillMatchResult

router = APIRouter(prefix="/skills", tags=["skills"])

class SkillSummary(BaseModel):
    name: str
    description: str
    triggers: List[str]
    category: str
    version: str
    allowed_roles: List[str]
    path: str

class MatchRequest(BaseModel):
    task: str
    context: Optional[str] = None
    role: Optional[str] = None
    max_skills: int = Field(default=2, ge=1, le=10)

class MatchResponseItem(BaseModel):
    skill: SkillSummary
    score: float
    matched_triggers: List[str]
    confidence: str
    reason: Optional[str] = None

class MatchResponse(BaseModel):
    task: str
    matches: List[MatchResponseItem]
    count: int

def _to_summary(skill: SkillDefinition) -> SkillSummary:
    return SkillSummary(
        name=skill.name,
        description=skill.description,
        triggers=skill.triggers,
        category=skill.category,
        version=skill.version,
        allowed_roles=skill.allowed_roles,
        path=skill.path
    )

@router.get("", response_model=List[SkillSummary])
def list_skills(role: Optional[str] = None):
    """
    Lists all available workflow skills registered in the catalog.
    Optionally filters by agent role compatibility.
    """
    skills = skills_registry.list_skills()
    if role:
        skills = [s for s in skills if skills_registry._matcher.is_role_permitted(s, role)]
    return [_to_summary(s) for s in skills]

@router.get("/{name}")
def get_skill(name: str):
    """
    Retrieves full details and workflow content for a named skill.
    """
    skill = skills_registry.get_skill(name)
    if not skill:
        raise HTTPException(status_code=404, detail=f"Skill '{name}' not found in catalog")
    return {
        "name": skill.name,
        "description": skill.description,
        "triggers": skill.triggers,
        "category": skill.category,
        "version": skill.version,
        "allowed_roles": skill.allowed_roles,
        "content": skill.content,
        "path": skill.path,
        "metadata": skill.metadata
    }

@router.post("/match", response_model=MatchResponse)
def match_skills_for_task(request: MatchRequest):
    """
    Runs the skill-matching algorithm against the provided task and context,
    returning candidate skills with match confidence and score.
    """
    pairs = skills_registry.match_skills(
        task=request.task,
        context=request.context,
        role=request.role,
        max_skills=request.max_skills
    )

    matches = []
    for skill, result in pairs:
        matches.append(MatchResponseItem(
            skill=_to_summary(skill),
            score=result.score,
            matched_triggers=result.matched_triggers,
            confidence=result.confidence,
            reason=result.reason
        ))

    return MatchResponse(
        task=request.task,
        matches=matches,
        count=len(matches)
    )

@router.post("/reload")
def reload_skills():
    """
    Hot-reloads manifest and skill files from disk without restarting service.
    """
    skills_registry.reload()
    return {
        "status": "reloaded",
        "skills_count": len(skills_registry.list_skills()),
        "skills": [s.name for s in skills_registry.list_skills()]
    }
