import os
import json
import tempfile
import pytest
from pathlib import Path
from unittest.mock import MagicMock, patch
from langchain_core.messages import AIMessage, SystemMessage

from app.skills import (
    skills_registry,
    SkillsRegistry,
    parse_skill_markdown,
    format_skills_for_prompt,
    SkillDefinition,
    SkillFrontmatter,
)
from app.schemas import StepRequest, MessageItem, ToolDefinition
from app.graph.prompt_builder import build_messages, build_system_message
from app.graph.react_engine import run_react_step


def test_parse_skill_markdown_valid():
    sample = """---
name: sample-workflow
description: "A sample workflow for testing frontmatter parsing"
triggers:
  - sample test
  - quick check
category: testing
version: 1.2.3
allowed_roles:
  - code
  - reviewer
author: Antigravity
---

# Sample Workflow Content

This is the body of the workflow.
Step 1: Verify test setup.
"""
    fm, content = parse_skill_markdown(sample)
    assert fm.name == "sample-workflow"
    assert "sample workflow" in fm.description
    assert fm.triggers == ["sample test", "quick check"]
    assert fm.category == "testing"
    assert fm.version == "1.2.3"
    assert fm.allowed_roles == ["code", "reviewer"]
    assert fm.extra.get("author") == "Antigravity"
    assert "# Sample Workflow Content" in content
    assert "Step 1: Verify test setup." in content


def test_parse_skill_markdown_invalid():
    with pytest.raises(ValueError, match="missing valid '---' YAML frontmatter"):
        parse_skill_markdown("# Just markdown without frontmatter")

    with pytest.raises(ValueError, match="must define a non-empty 'name' field"):
        parse_skill_markdown("""---
description: Missing name
---
Content""")


def test_registry_loads_four_core_skills():
    skills = skills_registry.list_skills()
    skill_names = {s.name for s in skills}
    expected_core = {"tdd-workflow", "security-review", "code-review", "build-fix"}
    assert expected_core.issubset(skill_names), f"Missing core skills in {skill_names}"

    for name in expected_core:
        skill = skills_registry.get_skill(name)
        assert skill is not None, f"Skill {name} must be accessible via get_skill"
        assert skill.name == name
        assert len(skill.description) > 10
        assert len(skill.triggers) > 0
        assert len(skill.content) > 100, f"Workflow content for {name} must not be empty"


def test_skill_matching_tdd_workflow():
    task = "Write unit tests for the authentication middleware using a strict TDD approach. Tests first!"
    matches = skills_registry.match_skills(task=task)
    assert len(matches) > 0
    matched_names = [s.name for s, r in matches]
    assert "tdd-workflow" in matched_names
    assert matches[0][1].score >= 10.0


def test_skill_matching_security_review():
    task = "Perform a thorough security review on the user input handler. Check for SQL injection and auth bypass."
    matches = skills_registry.match_skills(task=task)
    assert len(matches) > 0
    matched_names = [s.name for s, r in matches]
    assert "security-review" in matched_names


def test_skill_matching_code_review():
    task = "Review pull request #108 for code quality, architectural patterns, and error handling."
    matches = skills_registry.match_skills(task=task)
    assert len(matches) > 0
    matched_names = [s.name for s, r in matches]
    assert "code-review" in matched_names


def test_skill_matching_build_fix():
    task = "Build failed with TypeScript compiler error TS2322: Type 'string' is not assignable to type 'number'. Fix the build."
    matches = skills_registry.match_skills(task=task)
    assert len(matches) > 0
    matched_names = [s.name for s, r in matches]
    assert "build-fix" in matched_names


def test_skill_matching_unrelated_task_returns_empty():
    task = "What is the capital of Australia?"
    matches = skills_registry.match_skills(task=task)
    assert len(matches) == 0, "Unrelated task must match 0 skills to prevent context bloat"


def test_skills_reusable_across_agent_roles():
    """Verify that skills are not restricted to one agent owner and can be invoked across roles."""
    roles = ["code", "reviewer", "lead", "writer", "researcher", "general"]
    task = "Review code for security vulnerabilities and injection flaws"
    for role in roles:
        matches = skills_registry.match_skills(task=task, role=role)
        matched_names = [s.name for s, r in matches]
        assert "security-review" in matched_names, f"Role {role} should be able to invoke security-review"


def test_extensibility_new_skill_via_manifest_and_doc():
    """Requirement 5: Adding a new skill requires ONLY a markdown document + manifest entry, no code changes."""
    with tempfile.TemporaryDirectory() as tmpdir:
        tmppath = Path(tmpdir)
        skill_doc_dir = tmppath / "custom-migration"
        skill_doc_dir.mkdir(parents=True)
        doc_path = skill_doc_dir / "SKILL.md"

        doc_content = """---
name: custom-migration
description: "Database migration rollout protocol with backward-compatible schema changes"
triggers:
  - database migration
  - schema change
  - db migration
category: database
version: 1.0.0
---

# Database Migration Protocol
1. Write forward-compatible schema migration.
2. Verify rollback step.
"""
        doc_path.write_text(doc_content, encoding="utf-8")

        manifest_content = {
            "version": "1.0.0",
            "skills": [
                {
                    "name": "custom-migration",
                    "description": "Database migration rollout protocol with backward-compatible schema changes",
                    "triggers": ["database migration", "schema change"],
                    "path": "custom-migration/SKILL.md"
                }
            ]
        }
        manifest_path = tmppath / "manifest.json"
        manifest_path.write_text(json.dumps(manifest_content), encoding="utf-8")

        # Initialize fresh registry with temporary path
        custom_registry = SkillsRegistry(skills_dir=tmppath)
        loaded = custom_registry.list_skills()
        assert len(loaded) == 1
        assert loaded[0].name == "custom-migration"
        assert "Database Migration Protocol" in loaded[0].content

        # Test matching on new skill without ANY Python code changes
        matches = custom_registry.match_skills("Deploy the new database migration to production")
        assert len(matches) == 1
        assert matches[0][0].name == "custom-migration"


def test_format_skills_for_prompt():
    tdd_skill = skills_registry.get_skill("tdd-workflow")
    formatted = format_skills_for_prompt([tdd_skill])
    assert "<active_workflow_skills>" in formatted
    assert "### Active Skill Workflow: tdd-workflow" in formatted
    assert "Red-Green-Refactor" in formatted

    empty_formatted = format_skills_for_prompt([])
    assert empty_formatted == ""


def test_react_step_auto_matches_skill_in_planning():
    mock_llm = MagicMock()
    mock_response = AIMessage(content="Following TDD workflow, writing failing test first.")
    mock_llm.invoke.return_value = mock_response
    mock_llm.bind_tools.return_value = mock_llm

    req = StepRequest(
        run_id="run-skill-tdd",
        task="Write failing unit tests for user profile service using TDD methodology",
        agent_role="code",
        agent_name="CodeAgent"
    )

    with patch("app.graph.react_engine.get_llm", return_value=mock_llm), \
         patch("app.graph.react_engine.get_resilient_llm", return_value=mock_llm):
        res = run_react_step(req)

    assert res.status == "completed"
    assert "tdd-workflow" in res.matched_skills

    # Also verify prompt contains active skill
    messages = build_messages(req, matched_skills=skills_registry.get_skills_by_name(res.matched_skills))
    sys_msg = messages[0].content
    assert "<active_workflow_skills>" in sys_msg
    assert "tdd-workflow" in sys_msg


def test_react_step_disable_skills_flag():
    mock_llm = MagicMock()
    mock_response = AIMessage(content="Direct execution without skills.")
    mock_llm.invoke.return_value = mock_response
    mock_llm.bind_tools.return_value = mock_llm

    req = StepRequest(
        run_id="run-skill-disabled",
        task="Write unit tests with TDD",
        agent_role="code",
        disable_skills=True
    )

    with patch("app.graph.react_engine.get_llm", return_value=mock_llm), \
         patch("app.graph.react_engine.get_resilient_llm", return_value=mock_llm):
        res = run_react_step(req)

    assert res.matched_skills == []


def test_react_step_force_skills_override():
    mock_llm = MagicMock()
    mock_response = AIMessage(content="Forced skill execution.")
    mock_llm.invoke.return_value = mock_response
    mock_llm.bind_tools.return_value = mock_llm

    req = StepRequest(
        run_id="run-skill-forced",
        task="Write a general function",
        agent_role="code",
        force_skills=["build-fix"]
    )

    with patch("app.graph.react_engine.get_llm", return_value=mock_llm), \
         patch("app.graph.react_engine.get_resilient_llm", return_value=mock_llm):
        res = run_react_step(req)

    assert res.matched_skills == ["build-fix"]


def test_skills_api_route_functions():
    from app.routes.skills import (
        list_skills,
        get_skill,
        match_skills_for_task,
        reload_skills,
        MatchRequest
    )
    from fastapi import HTTPException

    # 1. list_skills
    skills = list_skills()
    names = [s.name for s in skills]
    assert "tdd-workflow" in names
    assert "security-review" in names
    assert "code-review" in names
    assert "build-fix" in names

    # 2. get_skill
    single = get_skill("tdd-workflow")
    assert single["name"] == "tdd-workflow"
    assert "Red-Green-Refactor" in single["content"]

    # 3. get_skill nonexistent raises 404
    with pytest.raises(HTTPException) as exc_info:
        get_skill("unknown-skill-xyz")
    assert exc_info.value.status_code == 404

    # 4. match_skills_for_task
    match_payload = MatchRequest(
        task="Review pull request for SQL injection and security vulnerabilities",
        role="code",
        max_skills=2
    )
    match_resp = match_skills_for_task(match_payload)
    matched_names = [m.skill.name for m in match_resp.matches]
    assert "security-review" in matched_names

    # 5. reload_skills
    reload_resp = reload_skills()
    assert reload_resp["status"] == "reloaded"
    assert reload_resp["skills_count"] >= 4
    assert "security-review" in matched_names

