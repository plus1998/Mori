function isWorkReport(text: string) {
  const report = text
    .replace(/\s/g, "")
    .replace(/^(?:按照|根据|按)(?:之前的|原有的)?规则(?:来)?[，,]?/u, "")
    .replace(/[，,]?(?:按照|根据|按)规则(?:来|总结)?$/u, "");
  if (/^(?:写|生成|整理|汇总)(?:一下|一份|个)?(?:今天|今日|本周|本月)?的?(?:工作)?[日周月]报$/u.test(report))
    return true;
  const summary = /^(?:总结|汇总|整理|梳理|回顾|盘点)(?:一下|下)?我?(?:今天|今日|昨天|昨日|本周|这周|上周|本月|这个月|上月|上个月)我?的?/u;
  if (!summary.test(report)) return false;
  return /^(?:各个?项目的?)?(?:工作(?:内容|情况|进展|成果)?|开发进度|代码提交(?:记录)?|做了什么)$/u
    .test(report.replace(summary, ""));
}

/**
 * Only route standalone requests here. Context-dependent work, mixed requests and
 * follow-ups need the foreground assistant to prepare the worker's instructions.
 * This function receives the user's message, never IM history or retrieved text.
 */
export function automaticSubtask(message: string) {
  const text = message.trim();
  if (!text || text.length > 500 || /[\r\n？?]|亲自|自己来|本体|不用|不要|别用|无需|不准|禁止|不许|不需要|不想|先别|S-[a-f0-9]{12}/iu.test(text))
    return;
  const request = text
    .replace(/^(?:请|麻烦)?你?(?:帮我|给我|替我)?\s*/u, "")
    .replace(/[。！!\s]+$/u, "");
  const explicit = /^(?:(?:用|派|启动|开|让|交给)(?:一?个)?(?:后台)?分身(?:去|来|帮我)?|(?:在)?后台(?:帮我|执行|处理))\s*[：:,，]?\s*/u;
  const task = request.replace(explicit, "");
  if (!task || /^(?:继续|追加|停止|取消|恢复|重试|重新|再|刚才|上次|之前)|(?:刚才|上面|这个(?!月)|那个|上述|这些|那些|附件|截图|按原计划|进度如何|做得怎么样)/u.test(task))
    return;
  if (isWorkReport(task)) {
    return {
      title: "工作汇总",
      prompt: [
        text,
        "用 mori_list_skills 查找工作汇报技能，找到后用 mori_read_skill 读取。核对已保存的汇报范围、排除项及格式。按本机时区确定日期。",
        "用 mori_list_projects 确认项目，按需用 mori_run_project_bash 只读核对各项目 Git 提交，按项目去重汇总。标明未能核实的部分。只返回报告，由本体验收和发送。",
      ].join("\n"),
    };
  }
  if (task !== request && /^(?:查|搜|调研|分析|比较|对比|整理|汇总|总结|梳理|核对|核查|审阅|阅读|统计|收集|研究|评估|翻译|写一份).+/u.test(task))
    return { title: "后台任务", prompt: task };
  if (/^(?:调研|对比|比较|交叉核对|交叉验证)/u.test(task) &&
      /多款|多家|不同|几款|几家|和|与|、|优缺点|竞品/u.test(task) &&
      !/[，,。；;]|然后|顺便|提交|部署|推送|修改|修复|开发|付款|发给|提醒|每天|每周/u.test(task))
    return { title: "调研与核对", prompt: text };
}
