# 仓库约定

## README 修改限制

只有用户明确要求修改 README 时，才允许修改对应的 README 文件（包括各语言版本和子目录中的 README）。不得因功能开发、修复、重构或补充说明而擅自修改 README。

## 冒烟产物与设计产物

冒烟/CDP 验证产物（截图、DOM 导出、probe JSON、回放日志）和设计过程产物（HTML 设计稿、mock、对比图）统一写到仓库外的 `/tmp`，不准提交进 git，也不要在仓库里新建 `dev-notes/`、`docs/` 之类的目录存放这类文件。

需要长期保留的结论写进对应的 `.md` 正文，用文字描述，不附带截图或数据文件。

## Supabase 部署目标

用户要求部署或更新 Supabase 时，先读取本机项目记录 `$(git rev-parse --git-common-dir)/mori-supabase-local.md`（如存在），按其中指定的默认目标执行。不要仅凭 Supabase CLI 的 Cloud 关联缓存推断部署目标。
