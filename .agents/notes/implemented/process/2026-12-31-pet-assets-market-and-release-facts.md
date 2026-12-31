# Agent Note: Align pet assets ownership, market build and release facts

Status: implemented

## Problem

本仓宠物归属说明与 dsh-web 市场构建事实冲突：CONTRIBUTING.md 开头写「非默认宠物不属于这个仓库（除非内置默认）」，`dsh-pet-developer` 写「只有要成为内置默认的宠物才放进 `assets/<id>/`」。但 dsh-web `market-inputs.lock.json` 把 `pet` 输入映射到 `satellites/dsh-pet` 的 `assets/`，`market-build` 实际从该目录读出 12 个宠物产物，而 `package.json` `files` 只把 4 个宠物加 `assets/decorations` 打进 npm 包——`assets/` 正是全部 Workshop 宠物资产在仓内的存放位置，`files` 控制的是 npm 附带范围。两个文档还写把 `market/dist` 重建并提交（实际 dsh-web `market/dist/` git-ignored，由 `deploy-market.yml` 构建部署），CONTRIBUTING 发布段写「独立版本线」（与主仓 `tests/satellite-rows.spec.ts` 精确同版本 pin 测试冲突），直推描述写「协作者与所有者直接 push」（线上 ruleset 只豁免具名 `bypass_actors`：`zhu1090093659`、`Aa728848`，要求 PR 规则、0 审批与检查 `migrate script, typecheck, test and build`）。

## Decision

- 统一宠物资产口径：所有宠物资产目录位于本仓 `assets/<id>/` 并作为市场构建的 pinned 输入来源；`package.json` `files` 白名单只决定哪些默认宠物随 npm 包附带，其余 `assets/` 宠物经 Workshop / dsh-market.com 按需安装到 `$DSH_HOME/pets/<id>`。插件代码与 npm 发布（走本仓 release.yml 与主仓精确 pin）和市场资产上架（走 gitlink 与 deploy-market）分开表述。
- 修正 `dsh-pet-developer` 命令与验收清单：补上 CI 显式运行的两份脚本测试、`lib/` git-ignored 不提交、`dsh-pet.cjs install` 探针须用 scratch `DSH_HOME`、sprite2d 图集几何以 `src/manifest-v2.ts`/README 当前契约表为准，以及干净检出本地跑 `market:check` 前需先构建 `market/shell`。
- 市场与发布流程改为现行事实：`market/dist` 不入库、由 `deploy-market.yml` 拉 pinned 输入重建部署，本地 `market:check` 拒绝 `--local` off-pin 缓存；发布版本为家族同 `X.Y.Z` 且卫星先发，`release.yml` 要求 `docs/release-notes/vX.Y.Z.md` 存在，支持 `workflow_dispatch` 重跑已有 tag 恢复传播失败；直推权限按线上 ruleset 的具名 `bypass_actors` 与必需检查说明并指向实时 API。

## Alternatives considered

**把非默认宠物资产迁出本仓 `assets/` 到单独内容目录或仓库。** 否决：这属于改变市场构建输入映射与安装来源的架构改动，远超文档清理边界；现行 `market-inputs.lock.json` 和 `market-build` 已把 `assets/` 作为唯一宠物市场输入。

**保留 `market/dist` 提交说法但让贡献者 `git add -f` 强加入库。** 否决：直接违反 dsh-web `.gitignore` 与 `docs/engineering-invariants.md` 第 5 节「可重建产物不入库」不变量，也会与 CI 部署时重建的流程重复冲突。

**在文档里写死「所有 write 协作者都能直推」而不引用 ruleset。** 否决：与线上 API 返回的具名 `bypass_actors` 不符；具名规则配实时查询命令才能在 ruleset 调整时不误导贡献者。

## Consequences

`CONTRIBUTING.md` 与 `dsh-pet-developer` 对宠物目录归属、npm 白名单与市场分发的分工一致，不再引导贡献者把非默认宠物放错地方或提交 git-ignored 产物。文档中对几何细节只指向权威校验实现，减少行列数字漂移。

验证证据：本地核对 `market-inputs.lock.json`（`pet` -> `assets`）、`package.json` `files` 与脚本、`market-build` 输出统计（12 pets）、`.gitignore`（`lib/` 忽略、`git ls-files lib` 为 0）、`release.yml` Gate 与 notes 步骤，并以只读 `gh api repos/zhu1090093659/dsh-pet/rulesets` 核对审批数（0）、必需检查名和 bypass 名单（`zhu1090093659`、`Aa728848`）。提交前已在本地实跑通过（退出码均为 0）：`pnpm install --frozen-lockfile --ignore-scripts`、`node --test scripts/dsh-pet-migrate-v2.test.mjs scripts/dsh-pet.test.mjs`、`pnpm typecheck`、`pnpm test`（69 个测试文件、812 个测试全部通过）、`pnpm build`，build 后 `git status --porcelain` 只含本任务的 3 个文档/Note 文件；文档 frontmatter/相对链接/emoji/Note 结构检查通过。远端推送与 dsh-web gitlink 移动由同一流程在本提交落盘后进行。
