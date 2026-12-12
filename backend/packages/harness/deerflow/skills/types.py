from dataclasses import dataclass, field
from enum import StrEnum
from pathlib import Path

from deerflow.constants import DEFAULT_SKILLS_CONTAINER_PATH

SKILL_MD_FILE = "SKILL.md"

# Skill packages are ZIP archives. ``.skill`` is the name this project exports;
# marketplaces and source repositories hand out the same bytes as ``.zip``. The
# suffix only selects the "is this an archive?" branch, never the reader, so
# accepting both avoids forcing authors to rename a download before installing.
SKILL_ARCHIVE_SUFFIXES = (".skill", ".zip")


def is_skill_archive_name(name: str | Path) -> bool:
    """Return whether ``name`` ends with an accepted skill-archive suffix."""
    return Path(str(name)).suffix.casefold() in SKILL_ARCHIVE_SUFFIXES


class SkillCategory(StrEnum):
    """Source category for a skill.

    - ``PUBLIC``: skill visible to every user; ``Skill.origin`` distinguishes
      the release-bundled set from administrator-published team skills.
    - ``CUSTOM``: user-authored skill that can be edited or deleted.
    - ``INTEGRATION``: managed third-party integration skill, read-only.
    - ``LEGACY``: global custom skill from before user-isolation migration,
      presented as read-only (visible but not editable/deletable). These
      skills are mounted at ``/mnt/skills/legacy/<name>/`` in the sandbox.
    """

    PUBLIC = "public"
    CUSTOM = "custom"
    INTEGRATION = "integrations"
    LEGACY = "legacy"


class SkillOrigin(StrEnum):
    """Where a ``PUBLIC`` skill came from.

    - ``BUILTIN``: shipped with the release under ``skills/public/``.
    - ``MANAGED``: published by an administrator from their own custom skills
      into the data directory and shown to every user as read-only.

    The two share the ``PUBLIC`` category, the enabled-state file and the
    ``/mnt/skills/public/`` sandbox path, so a sandboxed agent cannot tell them
    apart. Only the management surfaces report the distinction, because only
    they can act on it (a managed skill can be unpublished, a built-in cannot).
    """

    BUILTIN = "builtin"
    MANAGED = "managed"


@dataclass(frozen=True)
class SecretRequirement:
    """A request-scoped secret a skill declares it needs (issue #3861).

    ``name`` is both the key looked up in the request's ``context.secrets`` and
    the environment variable name injected into the skill's sandbox subprocess
    when the skill is activated.
    """

    name: str
    optional: bool = False


@dataclass(frozen=True)
class Skill:
    """Represents a skill with its metadata and file path"""

    name: str
    description: str
    license: str | None
    skill_dir: Path
    skill_file: Path
    relative_path: Path  # Relative path from category root to skill directory
    category: SkillCategory  # 'public' or 'custom'
    allowed_tools: tuple[str, ...] | None = None
    enabled: bool = False  # Whether this skill is enabled
    required_secrets: tuple[SecretRequirement, ...] = field(default_factory=tuple)
    # Whether declared secrets may bind when the skill is in-context via an
    # autonomous model load (skill_context), or only on explicit /slash
    # activation. Frontmatter: ``secrets-autonomous`` (default true).
    secrets_autonomous: bool = True
    # Public skills only: release-bundled vs administrator-published.
    origin: SkillOrigin = SkillOrigin.BUILTIN
    # Set for ``origin=MANAGED`` from the publication metadata beside the
    # package. ``published_by`` is the publishing administrator's user id.
    published_by: str | None = None
    published_at: str | None = None
    # Whether a team-shared package with this name exists, regardless of
    # category. A publisher's own custom copy shadows the managed one, so this
    # is the only way its card can report that the team already runs it.
    published: bool = False

    @property
    def skill_path(self) -> str:
        """Returns the relative path from the category root (skills/{category}) to this skill's directory"""
        path = self.relative_path.as_posix()
        return "" if path == "." else path

    def get_container_path(self, container_base_path: str = DEFAULT_SKILLS_CONTAINER_PATH) -> str:
        """
        Get the full path to this skill in the container.

        Args:
            container_base_path: Base path where skills are mounted in the container

        Returns:
            Full container path to the skill directory
        """
        category_base = f"{container_base_path}/{self.category}"
        skill_path = self.skill_path
        if skill_path:
            return f"{category_base}/{skill_path}"
        return category_base

    def get_container_file_path(self, container_base_path: str = DEFAULT_SKILLS_CONTAINER_PATH) -> str:
        """
        Get the full path to this skill's main file (SKILL.md) in the container.

        Args:
            container_base_path: Base path where skills are mounted in the container

        Returns:
            Full container path to the skill's SKILL.md file
        """
        return f"{self.get_container_path(container_base_path)}/SKILL.md"

    def __repr__(self) -> str:
        return f"Skill(name={self.name!r}, description={self.description!r}, category={self.category!r})"
