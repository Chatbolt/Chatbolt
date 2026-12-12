from typing import List, Dict, Any, Optional
from pydantic import BaseModel, Field

class SkillFrontmatter(BaseModel):
    name: str
    description: str
    triggers: List[str] = Field(default_factory=list)
    category: Optional[str] = "general"
    version: Optional[str] = "1.0.0"
    allowed_roles: List[str] = Field(default_factory=lambda: ["*"])
    extra: Dict[str, Any] = Field(default_factory=dict)

class SkillDefinition(BaseModel):
    name: str
    description: str
    triggers: List[str] = Field(default_factory=list)
    content: str
    path: str
    category: str = "general"
    version: str = "1.0.0"
    allowed_roles: List[str] = Field(default_factory=lambda: ["*"])
    metadata: Dict[str, Any] = Field(default_factory=dict)

class SkillMatchResult(BaseModel):
    skill_name: str
    score: float
    matched_triggers: List[str] = Field(default_factory=list)
    confidence: str = "high"  # "high" | "medium" | "low"
    reason: Optional[str] = None

