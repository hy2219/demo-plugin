import glob
import json
import os
import re
import sys

import yaml

PLUGIN = "plugins/harness-kit"
problems = []


def frontmatter(path):
    text = open(path, encoding="utf-8").read()
    if not text.startswith("---\n"):
        return None, "no frontmatter"
    end = text.find("\n---\n", 4)
    if end < 0:
        return None, "unterminated frontmatter"
    try:
        return yaml.safe_load(text[4:end]), None
    except yaml.YAMLError as error:
        return None, f"invalid YAML: {str(error).splitlines()[0]} (quote the value)"


for path in sorted(glob.glob(f"{PLUGIN}/skills/*/SKILL.md")):
    data, error = frontmatter(path)
    if error:
        problems.append(f"{path}: {error}")
        continue
    folder = os.path.basename(os.path.dirname(path))
    if data.get("name") != folder:
        problems.append(f"{path}: name must equal the folder name '{folder}'")
    if not data.get("description"):
        problems.append(f"{path}: description is required")

agents = sorted(glob.glob(f"{PLUGIN}/agents/*.agent.md"))
if not agents:
    problems.append(f"{PLUGIN}/agents/: no agents (Copilot CLI loads plugin agents only from here)")
for path in agents:
    data, error = frontmatter(path)
    if error:
        problems.append(f"{path}: {error}")
        continue
    for key in ("name", "description"):
        if not data.get(key):
            problems.append(f"{path}: {key} is required")

AUTHORS = ("builder",)
REVIEWERS = ("reviewer",)
PLANNERS = ("spec-aligner",)


def model_family(model):
    return model.split(" (")[0].split()[0]


families = {}
for name in AUTHORS + REVIEWERS + PLANNERS:
    path = f"{PLUGIN}/agents/{name}.agent.md"
    data, error = frontmatter(path) if os.path.exists(path) else (None, "missing")
    model = (data or {}).get("model")
    if not isinstance(model, str) or not model.strip():
        problems.append(f"{path}: needs model: \"<model name> (<vendor>)\", so the builder, reviewer and spec-aligner run on three different model families")
        continue
    families[name] = model_family(model)
for index, name in enumerate(AUTHORS + REVIEWERS + PLANNERS):
    shared = [other for other in (AUTHORS + REVIEWERS + PLANNERS)[:index] if other in families and families.get(name) == families[other]]
    if name in families and shared:
        problems.append(f"{PLUGIN}/agents/{name}.agent.md: runs on the {families[name]} family that {', '.join(shared)} also runs on; pick a model from a family no other of builder, reviewer and spec-aligner uses")

for path in sorted(glob.glob(f"{PLUGIN}/skills/reference/references/*.md")):
    data, error = frontmatter(path)
    if error or not isinstance(data, dict) or not data.get("applyTo"):
        problems.append(f"{path}: needs frontmatter with applyTo, or Copilot never applies it ({error or 'applyTo missing'})")
    elif "/_." in data["applyTo"]:
        problems.append(f"{path}: applyTo has '_.' where a markdown formatter replaced '*.'")

ENVIRONMENT_PHRASES = ("cloud agent", "coding agent", "sandbox", "Copilot app", "VS Code")
ENVIRONMENT_VARIABLES = ("GITHUB_ACTIONS",)
DEPENDENCY_PREPARATION = (
    "com.github.copilot/scripts/ensure-env.sh",
    "com.github.copilot/scripts/ensure-env.test.mjs",
    "com.github.copilot/hooks/hooks.json",
    "skills/harness-start/templates/.github/workflows/copilot-setup-steps.yml",
    "skills/harness-start/SKILL.md",
    "bin/fetch-reference.sh",
    "README.md",
    "CHANGELOG.md",
    "plugin.json",
)
HEADING = re.compile(r"^(#+)\s")


def section_lines(path, title):
    lines = set()
    level = None
    for number, line in enumerate(open(path, encoding="utf-8", errors="ignore"), start=1):
        heading = HEADING.match(line)
        if heading and level is not None and len(heading.group(1)) <= level:
            level = None
        if heading and level is None and title in line:
            level = len(heading.group(1))
        if level is not None:
            lines.add(number)
    return lines


environment_patterns = (
    re.compile("|".join(re.escape(phrase) for phrase in ENVIRONMENT_PHRASES), re.IGNORECASE),
    re.compile(r"\b(" + "|".join(ENVIRONMENT_VARIABLES) + r")\b"),
)
for root, _, names in os.walk(PLUGIN):
    for name in names:
        path = os.path.join(root, name)
        relative = os.path.relpath(path, PLUGIN)
        if relative in DEPENDENCY_PREPARATION:
            continue
        for number, line in enumerate(open(path, encoding="utf-8", errors="ignore"), start=1):
            for found in filter(None, (pattern.search(line) for pattern in environment_patterns)):
                problems.append(f"{path}:{number}: environment name '{found.group(0)}'; only dependency preparation knows where it runs, so say it the same way for every environment")

STACK_NAMES = (
    "Kotlin", "Spring", "Gradle", "gradlew", "JDK", "React", "Vite", "Bun", "bunx", "Vitest", "Storybook", "Playwright",
    "Biome", "ktlint", "Spotless", "ArchUnit", "Stryker", "pitest", "Testcontainers", "WireMock", "PostgreSQL", "Postgres",
    "Tailwind", "TanStack", "JUnit", "MockK", "MockMvc", "Flyway", "MSW", "TypeScript", "ESLint", "Azure", "Terraform",
)
REFERENCE_LIST_SECTIONS = {"README.md": "References", "skills/harness-start/SKILL.md": "References"}
reference_rows = {
    relative: sorted(line.strip() for number, line in enumerate(open(f"{PLUGIN}/{relative}", encoding="utf-8"), start=1) if number in section_lines(f"{PLUGIN}/{relative}", title) and line.startswith("| [") )
    for relative, title in REFERENCE_LIST_SECTIONS.items()
}
if len({tuple(rows) for rows in reference_rows.values()}) != 1 or not next(iter(reference_rows.values())):
    problems.append("the References lists in " + " and ".join(REFERENCE_LIST_SECTIONS) + " must hold the same rows; harness-start shows its own list, never the README")
STACK_EXTENSIONS = ("kt", "kts", "java", "ts", "tsx", "jsx", "mts", "cts", "css", "scss", "gradle")
stack_pattern = re.compile(
    r"\b(" + "|".join(re.escape(name) for name in STACK_NAMES) + r")\b|(?<=\w)\.(?:" + "|".join(STACK_EXTENSIONS) + r")\b|\bapplication\*?\.ya?ml\b",
    re.IGNORECASE,
)
for root, _, names in os.walk(PLUGIN):
    for name in names:
        if name.endswith(".test.mjs"):
            continue
        path = os.path.join(root, name)
        relative = os.path.relpath(path, PLUGIN)
        exempt = section_lines(path, REFERENCE_LIST_SECTIONS[relative]) if relative in REFERENCE_LIST_SECTIONS else set()
        for number, line in enumerate(open(path, encoding="utf-8", errors="ignore"), start=1):
            if number in exempt:
                continue
            found = stack_pattern.search(line)
            if found:
                problems.append(f"{path}:{number}: stack name '{found.group(0)}'; the plugin names no stack: point at commands.* in .harness/config.yml, .github/instructions or .harness/code-rules.json, and put stack knowledge in the reference's stack pack")

COMMENT = re.compile(r"^\s*(//|/\*|#(?!!|\s*shellcheck ))")
for path in sorted(glob.glob(f"{PLUGIN}/**/*.mjs", recursive=True) + glob.glob(f"{PLUGIN}/**/*.sh", recursive=True)):
    for number, line in enumerate(open(path, encoding="utf-8"), 1):
        if COMMENT.match(line):
            problems.append(f"{path}:{number}: a comment; code carries no comments, a name says what and a test name says why")

SECTIONED = {os.path.basename(os.path.dirname(path)): path for path in glob.glob(f"{PLUGIN}/skills/*/SKILL.md")}
SECTIONED["AGENTS.md"] = f"{PLUGIN}/skills/harness-start/templates/AGENTS.md"
sections = {name: set(re.findall(r"^## (\d+[a-z]?)\. ", open(path, encoding="utf-8").read(), re.MULTILINE)) for name, path in SECTIONED.items()}
SECTION_TOKEN = re.compile(r"(?<![\w-])(" + "|".join(re.escape(name) for name in sorted(SECTIONED, key=len, reverse=True)) + r")(?![\w-])|§(\d+[a-z]?)(?:[–-](\d+[a-z]?))?")
own_document = {path: name for name, path in SECTIONED.items()}
for root, _, names in os.walk(PLUGIN):
    for name in names:
        path = os.path.join(root, name)
        if name == "CHANGELOG.md" or name.endswith(".test.mjs"):
            continue
        for number, line in enumerate(open(path, encoding="utf-8", errors="ignore"), start=1):
            named, named_end, target, last_end = None, -1, None, -1
            for token in SECTION_TOKEN.finditer(line):
                if token.group(1):
                    named, named_end = token.group(1), token.end()
                    continue
                if named and re.fullmatch(r"`?,?\s*", line[named_end:token.start()]):
                    target = named
                elif not (target and re.fullmatch(r"[\w ,]{0,25}", line[last_end:token.start()])):
                    target = own_document.get(path)
                named, last_end = None, token.end()
                for section in filter(None, token.group(2, 3)):
                    if target is None:
                        problems.append(f"{path}:{number}: §{section} names no skill; write it as <skill> §{section}")
                    elif section not in sections[target]:
                        problems.append(f"{path}:{number}: {target} has no section {section} (its numbered headings: {', '.join(sorted(sections[target])) or 'none'}); fix the reference or the heading")

if glob.glob(f"{PLUGIN}/com.github.copilot/agents/*"):
    problems.append(f"{PLUGIN}/com.github.copilot/agents/: not loaded by Copilot CLI; move agents to {PLUGIN}/agents/")
if os.path.exists(f"{PLUGIN}/hooks"):
    problems.append(f"{PLUGIN}/hooks/: not loaded; hooks belong in {PLUGIN}/com.github.copilot/hooks/hooks.json")
try:
    json.load(open(f"{PLUGIN}/com.github.copilot/hooks/hooks.json"))
except (OSError, ValueError) as error:
    problems.append(f"{PLUGIN}/com.github.copilot/hooks/hooks.json: {error}")

manifest = json.load(open(f"{PLUGIN}/plugin.json"))
market = json.load(open(".github/plugin/marketplace.json"))
listed = {entry["name"]: entry for entry in market["plugins"]}
if manifest["name"] not in listed or listed[manifest["name"]]["version"] != manifest["version"]:
    problems.append("plugin.json and .github/plugin/marketplace.json disagree on name or version")
if market.get("metadata", {}).get("version") != manifest["version"]:
    problems.append(f".github/plugin/marketplace.json: metadata.version is {market.get('metadata', {}).get('version')}, but plugin.json is {manifest['version']}; set it to {manifest['version']}")

for path in glob.glob(f"{PLUGIN}/skills/harness-start/templates/**/*.y*ml", recursive=True, include_hidden=True):
    try:
        yaml.safe_load(open(path, encoding="utf-8"))
    except yaml.YAMLError as error:
        problems.append(f"{path}: not valid YAML, so GitHub or the engines cannot read it: {error}")

TEMPLATE_CONFIG = f"{PLUGIN}/skills/harness-start/templates/.harness/config.yml"
template = yaml.safe_load(open(TEMPLATE_CONFIG))
if template.get("plugin") != f"harness-kit@{manifest['version']}":
    problems.append(f"{TEMPLATE_CONFIG}: plugin is {template.get('plugin')}, but the plugin is {manifest['version']}")
if template.get("reference", {}).get("repo") or template.get("reference", {}).get("ref"):
    problems.append(f"{TEMPLATE_CONFIG}: reference.repo and reference.ref stay empty; harness-start asks the requester which reference to use")

for entry in ("harness-start",):
    if "/../harness-loop/plugin.sh` first" not in open(f"{PLUGIN}/skills/{entry}/SKILL.md", encoding="utf-8").read():
        problems.append(f"skills/{entry}/SKILL.md: a session outside the Codespace must be told to run harness-loop/plugin.sh first; it signs the requester in and names the relay")

# Agents read every skill and agent file; the budget only goes down, so a rule that moves into an engine leaves room behind it.
INSTRUCTION_WORD_BUDGET = 12000
instruction_words = sum(len(open(path, encoding="utf-8").read().split()) for path in glob.glob(f"{PLUGIN}/skills/*/SKILL.md") + glob.glob(f"{PLUGIN}/agents/*.agent.md"))
if instruction_words > INSTRUCTION_WORD_BUDGET:
    problems.append(f"skills and agents hold {instruction_words} words, over the budget of {INSTRUCTION_WORD_BUDGET}: move a rule an engine enforces into its refusal or help text, or say it shorter")

if problems:
    print("✗ harness-kit plugin layout:\n  " + "\n  ".join(problems))
    sys.exit(1)
print(f"✓ harness-kit plugin: {len(glob.glob(PLUGIN + '/skills/*/SKILL.md'))} skills, {len(agents)} agents, hooks, manifest {manifest['version']}")
