import {expect,test} from "bun:test";
import {renderToStaticMarkup} from "react-dom/server";
import {FollowUpList} from "../src/renderer/MoriFollowUps";
import type {MoriFollowUpRow} from "../src/shared/mori-follow-ups";

test("follow-up list orders actual active and future rows before collapsed history, with no internal identifiers",()=>{
  const base={kind:"topic",sourceTitle:"原话题",platform:"desktop",revision:1,stage:"running",canReschedule:true,canCancel:true,canEditLegacy:false} as const;
  const rows:MoriFollowUpRow[]=[
    {...base,id:"opaque_history_1",title:"以前完成的跟进",status:"已完成",group:"history",stage:"done"},
    {...base,id:"opaque_future_2",title:"下次要跟进",status:"等待下次跟进",group:"waiting",nextAt:"2030-01-01T00:00:00.000Z"},
    {...base,id:"opaque_active_3",title:"当前执行跟进",status:"执行中",group:"active"},
  ];
  const html=renderToStaticMarkup(<FollowUpList rows={rows} onOpen={()=>{}}/>);
  expect(html.indexOf("当前执行跟进")).toBeLessThan(html.indexOf("下次要跟进"));
  expect(html).toContain("历史跟进");
  expect(html).not.toContain("以前完成的跟进");
  expect(html).not.toContain("opaque_");
  expect(renderToStaticMarkup(<FollowUpList rows={[]} onOpen={()=>{}}/>)).toContain("暂无跟进安排");
});
