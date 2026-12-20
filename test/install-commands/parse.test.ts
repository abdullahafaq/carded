import { describe, expect, it } from "vitest";
import type { PackageSpec } from "../../src/core/types.js";
import { parseInstallCommand, splitShellCommands } from "../../src/install-commands/parse.js";

const source = { file: "<command>" };

function npm(name: string, range?: string, exactVersion?: string): PackageSpec {
  return pkg("npm", name, range, exactVersion);
}

function pypi(name: string, range?: string, exactVersion?: string): PackageSpec {
  return pkg("pypi", name, range, exactVersion);
}

function pkg(
  ecosystem: PackageSpec["ecosystem"],
  name: string,
  range?: string,
  exactVersion?: string,
): PackageSpec {
  const spec: PackageSpec = { ecosystem, name };
  if (range !== undefined) spec.range = range;
  if (exactVersion !== undefined) spec.exactVersion = exactVersion;
  spec.source = source;
  return spec;
}

describe("parseInstallCommand: npm family", () => {
  it.each<[string, PackageSpec[]]>([
    ["npm i -D typescript@5 @types/node", [npm("typescript", "5"), npm("@types/node")]],
    ["npm install express", [npm("express")]],
    ["npm add lodash@4.17.21", [npm("lodash", "4.17.21", "4.17.21")]],
    ["npm isntall left-pad", [npm("left-pad")]],
    ["npm --prefix ./app install zod", [npm("zod")]],
    ["npm i -w packages/web react@^18", [npm("react", "^18")]],
    ["npm i --registry https://registry.example.com foo", [npm("foo")]],
    ["npm i --save-exact=true foo", [npm("foo")]],
    ["npm i alias@npm:real-pkg@^2", [npm("real-pkg", "^2")]],
    ["sudo npm i -g yarn", [npm("yarn")]],
    ["sudo -u root -E npm i -g pnpm", [npm("pnpm")]],
    ["pnpm add -w lodash", [npm("lodash")]],
    ["pnpm --filter web add -D vitest", [npm("vitest")]],
    ["pnpm install zod", [npm("zod")]],
    ["yarn add react@^18 react-dom", [npm("react", "^18"), npm("react-dom")]],
    ["yarn global add serve", [npm("serve")]],
    ["bun add zod", [npm("zod")]],
    ["bun i -d @biomejs/biome", [npm("@biomejs/biome")]],
    ["/usr/local/bin/npm.cmd i chalk", [npm("chalk")]],
  ])("%s", (command, expected) => {
    expect(parseInstallCommand(command)).toStrictEqual(expected);
  });

  it.each([
    "npm install",
    "npm i",
    "npm ci",
    "CI=1 npm ci",
    "npm run build",
    "npm test",
    "npm i --save-dev",
    "pnpm install",
    "pnpm i --frozen-lockfile",
    "yarn",
    "yarn install",
    "yarn build",
    "bun install",
    "bun run dev",
    "npm i https://x.tgz",
    "npm i ./local.tgz",
    "npm i user/repo",
    "npm i github:user/repo",
    "npm i file:../x",
    "npm i git+ssh://git@github.com:user/repo.git",
    "npm i ../sibling",
    "npm i $PKG",
  ])("finds nothing in %s", (command) => {
    expect(parseInstallCommand(command)).toStrictEqual([]);
  });
});

describe("parseInstallCommand: package runners", () => {
  it.each<[string, PackageSpec[]]>([
    ["npx -y create-vite@latest my-app", [npm("create-vite", "latest")]],
    ["npx --yes -- cowsay hello", [npm("cowsay")]],
    ["npx tsc --init", [npm("tsc")]],
    ["npx -p typescript -p ts-node ts-node script.ts", [npm("typescript"), npm("ts-node")]],
    ["npx --package=@angular/cli ng new app", [npm("@angular/cli")]],
    ["npm exec -- prettier --write .", [npm("prettier")]],
    ["npm x eslint .", [npm("eslint")]],
    ["pnpm dlx degit user/repo my-app", [npm("degit")]],
    ["pnpx shadcn@latest init", [npm("shadcn", "latest")]],
    ["yarn dlx create-next-app", [npm("create-next-app")]],
    ["bunx cowsay hi", [npm("cowsay")]],
    ["bun x prisma generate", [npm("prisma")]],
  ])("%s", (command, expected) => {
    expect(parseInstallCommand(command)).toStrictEqual(expected);
  });

  it("finds nothing for npx -c, which runs a shell string", () => {
    expect(parseInstallCommand("npx -c 'echo hi'")).toStrictEqual([]);
  });
});

describe("parseInstallCommand: create and init", () => {
  it.each<[string, PackageSpec[]]>([
    ["npm create vite@latest my-app -- --template react", [npm("create-vite", "latest")]],
    ["npm init vite", [npm("create-vite")]],
    ["npm init @angular", [npm("@angular/create")]],
    ["npm init @angular@17", [npm("@angular/create", "17")]],
    ["npm init @scope/app", [npm("@scope/create-app")]],
    ["pnpm create next-app@14", [npm("create-next-app", "14")]],
    ["yarn create react-app my-app", [npm("create-react-app")]],
    ["bun create hono my-app", [npm("create-hono")]],
  ])("%s", (command, expected) => {
    expect(parseInstallCommand(command)).toStrictEqual(expected);
  });

  it.each(["npm init", "npm init -y", "bun create ./template", "bun create user/repo"])(
    "finds nothing in %s",
    (command) => {
      expect(parseInstallCommand(command)).toStrictEqual([]);
    },
  );
});

describe("parseInstallCommand: Python family", () => {
  it.each<[string, PackageSpec[]]>([
    [
      'pip install "requests[socks]>=2.31" flask==3.0.0',
      [pypi("requests", ">=2.31"), pypi("flask", "==3.0.0", "3.0.0")],
    ],
    ["python3 -m pip install --upgrade pip", [pypi("pip")]],
    ["python -m pip install -U --user httpx", [pypi("httpx")]],
    ["python3.12 -I -m pip install rich", [pypi("rich")]],
    ["py -mpip install numpy", [pypi("numpy")]],
    ["pip3 install -q --no-cache-dir torch", [pypi("torch")]],
    ["pip3.11 install requests", [pypi("requests")]],
    ["pip install -r requirements.txt numpy", [pypi("numpy")]],
    ["pip install -rrequirements.txt pandas", [pypi("pandas")]],
    ["pip install -i https://test.pypi.org/simple/ thing", [pypi("thing")]],
    ["pip install 'numpy==1.26.*'", [pypi("numpy", "==1.26.*")]],
    ["uv pip install numpy", [pypi("numpy")]],
    ["uv pip install -p 3.12 polars", [pypi("polars")]],
    ["uv add httpx", [pypi("httpx")]],
    ["uv add --dev 'pytest>=8' ruff", [pypi("pytest", ">=8"), pypi("ruff")]],
    ["uv add --group lint mypy", [pypi("mypy")]],
    ["uv tool install ruff", [pypi("ruff")]],
    ["uvx ruff check .", [pypi("ruff")]],
    ["uvx ruff@0.7.2 check", [pypi("ruff", "0.7.2", "0.7.2")]],
    ["uvx black@latest .", [pypi("black", "latest")]],
    ["uvx --from httpie http GET example.com", [pypi("httpie")]],
    ["uvx --with rich python", [pypi("python"), pypi("rich")]],
    ["pipx install black", [pypi("black")]],
    ["pipx run cowsay moo", [pypi("cowsay")]],
    ["pipx run --spec httpie http", [pypi("httpie")]],
    ["poetry add pendulum@^2.0.5", [pypi("pendulum", "^2.0.5")]],
    ["poetry add httpx@0.27.2", [pypi("httpx", "0.27.2", "0.27.2")]],
    ["poetry add django@latest", [pypi("django", "latest")]],
    ["poetry add 'requests[security]>=2.31'", [pypi("requests", ">=2.31")]],
    ["poetry add --group dev pytest", [pypi("pytest")]],
    ["python -m poetry add rich", [pypi("rich")]],
  ])("%s", (command, expected) => {
    expect(parseInstallCommand(command)).toStrictEqual(expected);
  });

  it.each([
    "pip install -r requirements.txt",
    "pip install -e .",
    "pip install ./local",
    "pip install .",
    "pip install ../pkg",
    "pip install git+https://github.com/user/repo.git",
    "pip install https://example.com/pkg-1.0.tar.gz",
    "pip install pkg-1.0-py3-none-any.whl",
    "pip install 'pkg @ https://example.com/pkg.zip'",
    "pip list",
    "pip freeze",
    "pip download requests",
    "python script.py install requests",
    "python -c 'import pip'",
    "python -m venv .venv",
    "uv sync",
    "uv pip compile requirements.in",
    "uv run pytest",
    "poetry install",
    "poetry add ../local-lib",
    "poetry add git+https://github.com/user/repo.git",
  ])("finds nothing in %s", (command) => {
    expect(parseInstallCommand(command)).toStrictEqual([]);
  });
});

describe("parseInstallCommand: shell handling", () => {
  it("only matches when the command word is the package manager", () => {
    expect(parseInstallCommand('echo "npm install foo"')).toStrictEqual([]);
    expect(parseInstallCommand("echo npm install foo")).toStrictEqual([]);
    expect(parseInstallCommand("git commit -m 'pip install bar'")).toStrictEqual([]);
    expect(parseInstallCommand("grep -r 'npm i' .")).toStrictEqual([]);
  });

  it("splits chained commands", () => {
    expect(parseInstallCommand("cd app && npm install && npm i express")).toStrictEqual([
      npm("express"),
    ]);
    expect(
      parseInstallCommand("npm i a; pip install b || yarn add c | cat & bun add d\nuv add e"),
    ).toStrictEqual([npm("a"), pypi("b"), npm("c"), npm("d"), pypi("e")]);
  });

  it("strips env assignments and wrappers", () => {
    expect(parseInstallCommand("CI=1 NODE_ENV=production npm i foo")).toStrictEqual([npm("foo")]);
    expect(parseInstallCommand("env -i PATH=/bin npm i foo")).toStrictEqual([npm("foo")]);
    expect(parseInstallCommand("time nohup pip install bar")).toStrictEqual([pypi("bar")]);
    expect(parseInstallCommand("(cd web && pnpm add zod)")).toStrictEqual([npm("zod")]);
  });

  it("drops redirections and comments", () => {
    expect(parseInstallCommand("npm i foo > out.log 2>&1")).toStrictEqual([npm("foo")]);
    expect(parseInstallCommand("npm i foo &> /dev/null")).toStrictEqual([npm("foo")]);
    expect(parseInstallCommand("pip install requests>=2")).toStrictEqual([pypi("requests")]);
    expect(parseInstallCommand("npm i foo # bar baz")).toStrictEqual([npm("foo")]);
  });

  it("dedupes repeated packages", () => {
    expect(parseInstallCommand("npm i foo && npm i foo bar")).toStrictEqual([
      npm("foo"),
      npm("bar"),
    ]);
  });

  it("handles line continuations and escaped spaces", () => {
    expect(parseInstallCommand("npm install \\\n  express \\\n  zod")).toStrictEqual([
      npm("express"),
      npm("zod"),
    ]);
  });

  it("never throws on garbage", () => {
    for (const input of [
      "",
      "   ",
      "'",
      '"',
      "\\",
      "&&&",
      "|||",
      ">>",
      "npm i '",
      'pip "',
      "(((",
    ]) {
      expect(() => parseInstallCommand(input)).not.toThrow();
    }
  });
});

describe("parseInstallCommand: nested and wrapped commands", () => {
  it.each<[string, PackageSpec[]]>([
    ['sh -c "npm install evilpkg"', [npm("evilpkg")]],
    ["bash -lc 'pip install evilpkg'", [pypi("evilpkg")]],
    ["zsh -c 'yarn add x'", [npm("x")]],
    ["dash -e -c 'pnpm add x'", [npm("x")]],
    ["bash -o pipefail -c 'npm i x | cat'", [npm("x")]],
    ["sudo sh -c 'cd /app && npm i x'", [npm("x")]],
    ["sh -c \"bash -c 'npm i deep'\"", [npm("deep")]],
    ['eval "npm i x"', [npm("x")]],
    ["echo `npm i evilpkg`", [npm("evilpkg")]],
    ["echo $(npm i evilpkg)", [npm("evilpkg")]],
    ['echo "$(npm i evilpkg)"', [npm("evilpkg")]],
    ['echo "`pip install evilpkg`"', [pypi("evilpkg")]],
    ["uv run --with evilpkg x.py", [pypi("evilpkg")]],
    ["uv run -w evilpkg x.py", [pypi("evilpkg")]],
    ["uv run --with a,b python", [pypi("a"), pypi("b")]],
    ["uv run --with 'foo>=1,<2' python", [pypi("foo", ">=1,<2")]],
    ["uvx --with a,b ruff", [pypi("ruff"), pypi("a"), pypi("b")]],
    ["pipx inject venv evilpkg", [pypi("evilpkg")]],
    ["pipx inject --include-apps venv a b", [pypi("a"), pypi("b")]],
    ["npm install-test evilpkg", [npm("evilpkg")]],
    ["npm it evilpkg", [npm("evilpkg")]],
    ["corepack pnpm add evilpkg", [npm("evilpkg")]],
    ["corepack yarn add x", [npm("x")]],
    ["corepack npm i x", [npm("x")]],
    ["corepack pnpm@9.1.0 add x", [npm("x")]],
    ['env -S "npm i evilpkg"', [npm("evilpkg")]],
    ["env --split-string='pip install x'", [pypi("x")]],
    ['env -i -S "FOO=1 npm i x"', [npm("x")]],
    ["env FOO=1 npm i x", [npm("x")]],
    ["xargs npm install x", [npm("x")]],
    ["cat list | xargs -n 1 pip install y", [pypi("y")]],
    ["xargs -I {} npm i x", [npm("x")]],
    ["timeout 60 npm i x", [npm("x")]],
    ["nice -n 10 pip install x", [pypi("x")]],
  ])("%s", (command, expected) => {
    expect(parseInstallCommand(command)).toStrictEqual(expected);
  });

  it.each([
    "bash script.sh",
    "sh ./install.sh npm i x",
    "bash -- npm i x",
    "bash -c",
    "uv run --with-requirements reqs.txt app.py",
    "uv run --with-editable ./lib app.py",
    "pipx inject venv",
    "pipx inject venv ./local",
    "corepack enable",
    "corepack use pnpm@9",
    "env",
    "env -S",
    "xargs npm install",
    "echo '`npm i x`'",
    "echo '$(npm i x)'",
  ])("finds nothing in %s", (command) => {
    expect(parseInstallCommand(command)).toStrictEqual([]);
  });

  it("stops recursing on absurd nesting", () => {
    let command = "npm i deep";
    for (let level = 0; level < 20; level++) command = `eval ${JSON.stringify(command)}`;
    expect(() => parseInstallCommand(command)).not.toThrow();
  });
});

describe("splitShellCommands", () => {
  it.each<[string, string[][]]>([
    ["npm i foo", [["npm", "i", "foo"]]],
    ["a && b || c ; d | e & f", [["a"], ["b"], ["c"], ["d"], ["e"], ["f"]]],
    ["echo 'a b' \"c d\"", [["echo", "a b", "c d"]]],
    ['echo "say \\"hi\\" \\$HOME"', [["echo", 'say "hi" $HOME']]],
    ["echo 'no \\escape'", [["echo", "no \\escape"]]],
    ["echo a\\ b", [["echo", "a b"]]],
    ["echo a'b'\"c\"", [["echo", "abc"]]],
    ["echo ''", [["echo", ""]]],
    ["cmd > out 2>> err < in", [["cmd"]]],
    ["cmd 2>&1 | tee log", [["cmd"], ["tee", "log"]]],
    ["a # comment && b", [["a"]]],
    ["a#b", [["a#b"]]],
    ["a \\\n b", [["a", "b"]]],
    ["a\r\nb", [["a"], ["b"]]],
    ["", []],
    ["echo `npm i x`", [["echo"], ["npm", "i", "x"]]],
    [
      'echo "a $(npm i x) b"',
      [
        ["echo", "a $(npm i x) b"],
        ["npm", "i", "x"],
      ],
    ],
  ])("%j", (input, expected) => {
    expect(splitShellCommands(input)).toStrictEqual(expected);
  });
});
