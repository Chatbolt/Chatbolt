import re
from typing import List, Optional, Tuple
from app.skills.models import SkillDefinition, SkillMatchResult

STOP_WORDS = {
    "a", "an", "the", "and", "or", "in", "on", "at", "to", "for", "of", "with",
    "by", "is", "are", "was", "were", "be", "this", "that", "it", "from", "as",
    "use", "when", "how", "what", "can", "should", "will", "do", "does", "did"
}

class SkillMatcher:
    """
    Intelligent, deterministic skill matcher.
    Given a task and optional context, scores skills by trigger phrases,
    exact keywords, and semantic description overlap.
    """

    def __init__(self, match_threshold: float = 5.0):
        self.match_threshold = match_threshold

    def is_role_permitted(self, skill: SkillDefinition, role: Optional[str]) -> bool:
        if not role:
            return True
        allowed = [r.lower().strip() for r in skill.allowed_roles]
        if "*" in allowed or "all" in allowed:
            return True
        return role.lower().strip() in allowed

    def match(
        self,
        skills: List[SkillDefinition],
        task: str,
        context: Optional[str] = None,
        role: Optional[str] = None,
        max_skills: int = 2
    ) -> List[Tuple[SkillDefinition, SkillMatchResult]]:
        """
        Matches and ranks candidate skills against the input task and context.
        Returns a list of (SkillDefinition, SkillMatchResult) pairs that pass the threshold.
        """
        if not task or not task.strip():
            return []

        task_clean = task.strip().lower()
        context_clean = (context or "").strip().lower()
        # Combine task and context (weighting task much higher)
        combined_text = f"{task_clean}\n{context_clean[:1000]}"

        results = []

        for skill in skills:
            if not self.is_role_permitted(skill, role):
                continue

            score = 0.0
            matched_triggers = []
            reason_parts = []

            # 1. Skill name check
            skill_name_clean = skill.name.lower()
            skill_name_spaced = skill_name_clean.replace("-", " ")
            if skill_name_clean in task_clean or skill_name_spaced in task_clean:
                score += 15.0
                matched_triggers.append(skill.name)
                reason_parts.append(f"Explicit skill name match '{skill.name}'")

            # 2. Trigger check
            for trigger in skill.triggers:
                trig_clean = trigger.lower().strip()
                if not trig_clean:
                    continue

                # Check if multi-word trigger or single-word
                if " " in trig_clean or "-" in trig_clean:
                    # Multi-word phrase matching
                    variations = [trig_clean, trig_clean.replace("-", " ")]
                    if any(v in task_clean for v in variations):
                        score += 10.0
                        matched_triggers.append(trigger)
                        reason_parts.append(f"Task matched trigger phrase '{trigger}'")
                    elif any(v in combined_text for v in variations):
                        score += 5.0
                        matched_triggers.append(trigger)
                        reason_parts.append(f"Context matched trigger phrase '{trigger}'")
                else:
                    # Single word check with word boundaries
                    pattern = rf"\b{re.escape(trig_clean)}\b"
                    if re.search(pattern, task_clean):
                        score += 8.0
                        matched_triggers.append(trigger)
                        reason_parts.append(f"Task matched trigger keyword '{trigger}'")
                    elif re.search(pattern, combined_text):
                        score += 4.0
                        matched_triggers.append(trigger)
                        reason_parts.append(f"Context matched trigger keyword '{trigger}'")

            # 3. Description keyword overlap
            desc_tokens = set(re.findall(r"\b[a-zA-Z]{3,}\b", skill.description.lower())) - STOP_WORDS
            task_tokens = set(re.findall(r"\b[a-zA-Z]{3,}\b", task_clean)) - STOP_WORDS
            overlap = desc_tokens.intersection(task_tokens)
            if overlap:
                overlap_score = min(5.0, len(overlap) * 1.5)
                score += overlap_score
                if not matched_triggers and overlap_score >= 3.0:
                    reason_parts.append(f"Description overlap on {list(overlap)[:3]}")

            # 4. Filter by threshold
            if score >= self.match_threshold:
                # Deduplicate matched triggers while preserving order
                unique_triggers = list(dict.fromkeys(matched_triggers))
                confidence = "high" if score >= 12.0 else "medium"
                match_result = SkillMatchResult(
                    skill_name=skill.name,
                    score=score,
                    matched_triggers=unique_triggers,
                    confidence=confidence,
                    reason="; ".join(reason_parts) if reason_parts else "Matched task criteria"
                )
                results.append((skill, match_result))

        # Sort by score descending
        results.sort(key=lambda item: item[1].score, reverse=True)

        # Cap at max_skills
        return results[:max_skills]

