"""Skill templates offered in Capability Center > Skills > Community.

These are prompts, not packages. The catalog ships with the product and the
"add" button hands a prepared instruction to the agent, which builds the skill
with the ``skill-creator`` skill. Nothing here is installed directly, so the
catalog cannot widen the trust boundary: whatever the agent writes still has to
pass SkillScan and the executable-consent step on the way to disk.

Every template declares ``skill_name`` so the listing can mark a template as
already added by matching the caller's installed skills, and ``slot`` — a
substring of ``prompt`` — so the composer can select the part the user is
expected to edit instead of leaving them to hunt for it.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Final


@dataclass(frozen=True, slots=True)
class SkillTemplate:
    """One card in the community tab."""

    id: str
    name: str
    description: str
    category: str
    skill_name: str
    prompt: str
    slot: str


_COMMON_REQUIREMENTS: Final = (
    "- 目录放在 skills/custom/{skill_name}/，包含 SKILL.md 和必要的脚本\n"
    "- SKILL.md 的 frontmatter 必须含 name 和 description，description 要写清“什么时候该用它”\n"
    "- 正文写清触发条件、输入格式、输出结构，以及失败时怎么处理\n"
    "- 不要写死人名、项目名或路径，用参数或占位符代替\n"
    "- 直接动手建，不要先反问我；我没写清的细节按合理默认值补齐，"
    "最后列出你替我做了哪些假设，我再改\n"
    "- 建好后告诉我这个技能怎么调用、需要我提供什么"
)


def _prompt(skill_name: str, purpose: str, details: str, slot: str) -> str:
    return (
        f"用 skill-creator 技能帮我创建一个技能，现在就建，不要先问我。\n\n"
        f"技能名：{skill_name}\n"
        f"用途：{purpose}\n\n"
        f"要求：\n{_COMMON_REQUIREMENTS.format(skill_name=skill_name)}\n"
        f"{details}\n\n"
        f"最后一行是我的补充；如果我原样留着没改，就当没有额外要求：\n{slot}"
    )


_WEEKLY_SLOT: Final = "【补充：你们周报的固定字段和你个人的汇报习惯】"
_MEETING_SLOT: Final = "【补充：你希望纪要里必须出现的部分】"
_REVIEW_SLOT: Final = "【补充：你们团队的评审关注点和技术栈】"
_CHANGELOG_SLOT: Final = "【补充：你的版本号规则和面向的读者】"
_CSV_SLOT: Final = "【补充：你手上表格的列名和脏数据长什么样】"
_API_SLOT: Final = "【补充：你的接口定义来源和文档风格】"
_RESEARCH_SLOT: Final = "【补充：你要长期跟踪的主题和信源】"
_RELEASE_SLOT: Final = "【补充：发布前必须逐项确认的检查项】"


_TEMPLATES: Final = (
    SkillTemplate(
        id="weekly-report",
        name="周报整理",
        description="把零散的日报、提交记录和待办整理成一份结构化周报。",
        category="效率",
        skill_name="weekly-report",
        slot=_WEEKLY_SLOT,
        prompt=_prompt(
            "weekly-report",
            "把一周里零散的记录（提交、日报、待办）整理成一份可直接发出的周报。",
            "- 输出固定分四段：本周完成、进行中、风险与阻塞、下周计划\n- 同类事项合并，不逐条罗列流水账\n- 风险要写清影响面和需要谁决策",
            _WEEKLY_SLOT,
        ),
    ),
    SkillTemplate(
        id="meeting-notes",
        name="会议纪要",
        description="把会议记录或转写稿压成结论、待办和责任人三部分。",
        category="效率",
        skill_name="meeting-notes",
        slot=_MEETING_SLOT,
        prompt=_prompt(
            "meeting-notes",
            "把会议记录或语音转写稿整理成能直接发群的纪要。",
            "- 先给三到五条结论，再列待办（谁 / 做什么 / 什么时候）\n- 没有结论的讨论要标注“未达成一致”，不要替人拍板\n- 保留关键数字和日期，删掉寒暄和重复表述",
            _MEETING_SLOT,
        ),
    ),
    SkillTemplate(
        id="code-review",
        name="代码评审清单",
        description="按固定检查项评审一段改动，输出可直接贴到 PR 的意见。",
        category="研发",
        skill_name="code-review",
        slot=_REVIEW_SLOT,
        prompt=_prompt(
            "code-review",
            "对一个改动按固定清单评审，输出能直接贴进 PR 的评论。",
            "- 检查项至少覆盖：正确性、边界条件、错误处理、并发与幂等、可读性、测试\n- 每条意见给出文件与行为位置，并说明“为什么是问题”\n- 区分阻塞项和建议项，不要用模糊语气",
            _REVIEW_SLOT,
        ),
    ),
    SkillTemplate(
        id="changelog",
        name="发布说明",
        description="把提交记录整理成面向使用者的版本更新说明。",
        category="研发",
        skill_name="changelog-generator",
        slot=_CHANGELOG_SLOT,
        prompt=_prompt(
            "changelog-generator",
            "把一段提交记录整理成面向使用者的版本更新说明。",
            "- 按新增、改进、修复、破坏性变更分组，破坏性变更放最前\n- 面向使用者描述影响，不要照抄提交标题\n- 每条一句话，能带上版本号或影响范围更好",
            _CHANGELOG_SLOT,
        ),
    ),
    SkillTemplate(
        id="csv-cleanup",
        name="表格清洗",
        description="识别表格里的重复、缺失和格式不一致，产出清洗后的结果与说明。",
        category="数据",
        skill_name="table-cleanup",
        slot=_CSV_SLOT,
        prompt=_prompt(
            "table-cleanup",
            "对一份 CSV 或 Excel 做清洗，并说明每一步改了什么。",
            "- 先做体检：行列数、重复行、空值分布、列类型异常\n- 清洗动作要可回溯，输出变更前后的对比和计数\n- 破坏性操作（删行、合并列）必须先列清单等我确认",
            _CSV_SLOT,
        ),
    ),
    SkillTemplate(
        id="api-doc",
        name="接口文档",
        description="从代码或接口定义生成带示例的接口文档。",
        category="研发",
        skill_name="api-doc-writer",
        slot=_API_SLOT,
        prompt=_prompt(
            "api-doc-writer",
            "从一个接口定义或实现代码生成可直接发布的接口文档。",
            "- 每个接口写清用途、请求方法、路径、参数表、返回结构、错误码\n- 参数表标注必填与类型，给出一个真实可用的请求示例\n- 不要编造不存在的字段，缺信息就列出来问我",
            _API_SLOT,
        ),
    ),
    SkillTemplate(
        id="web-research",
        name="资料汇总",
        description="按主题抓取多个来源，去重后汇总成带出处的结论。",
        category="研究",
        skill_name="topic-research",
        slot=_RESEARCH_SLOT,
        prompt=_prompt(
            "topic-research",
            "围绕一个主题收集多个来源并汇总成带出处的结论。",
            "- 每个结论后面标出处链接和日期\n- 来源之间冲突时并列呈现，不要自行取舍\n- 明确区分“来源说的”和“你的推断”",
            _RESEARCH_SLOT,
        ),
    ),
    SkillTemplate(
        id="release-checklist",
        name="发布检查",
        description="发布前逐项核对配置、依赖、回滚方案，输出通过的检查表。",
        category="运维",
        skill_name="release-checklist",
        slot=_RELEASE_SLOT,
        prompt=_prompt(
            "release-checklist",
            "在发布前逐项核对检查项，并给出一份可留档的检查结果。",
            "- 检查项至少覆盖：配置变更、依赖版本、数据库迁移、灰度范围、回滚步骤、监控告警\n- 每项给出通过 / 不通过 / 不适用，不通过要写影响\n- 任何一项不通过就明确说“不建议发布”，不要含糊",
            _RELEASE_SLOT,
        ),
    ),
)


def list_skill_templates() -> list[dict[str, str]]:
    """Return the catalog in wire shape, order preserved.

    A fresh list of dicts each call: the endpoint hands these to FastAPI's
    response model, and a caller mutating one must not edit the module-level
    catalog.
    """
    return [asdict(template) for template in _TEMPLATES]


def get_skill_template(template_id: str) -> dict[str, str] | None:
    """Return one template by id, or ``None`` when the id is unknown."""
    for template in _TEMPLATES:
        if template.id == template_id:
            return asdict(template)
    return None
