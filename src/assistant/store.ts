import type { JarvisDatabase } from "../storage/database.js";
import { priorityRank } from "./notification-policy.js";

const now = () => new Date().toISOString();

const parseTags = (text: string): string[] => {
  try {
    const value = JSON.parse(text);
    return Array.isArray(value) ? value.map(String) : [];
  } catch {
    return [];
  }
};

/** SQL that ranks a priority column: low 0, normal 1, high 2, critical 3. */
const RANK = (column: string) =>
  `CASE ${column} WHEN 'low' THEN 0 WHEN 'high' THEN 2 WHEN 'critical' THEN 3 ELSE 1 END`;

type AlarmRow = { id: number; name: string; sound: string | null };

export interface NoteChanges {
  title?: string;
  body?: string;
  append?: string;
  tags?: string[];
  addTags?: string[];
  removeTags?: string[];
  pinned?: boolean;
}

export class AssistantStore {
  constructor(private readonly database: JarvisDatabase) {}

  ensureConversation(id:string, title?:string) {
    const existing=this.database.db.prepare("SELECT * FROM conversations WHERE id=?").get(id);
    if(existing) return existing;
    const at=now();
    this.database.db.prepare(
      "INSERT INTO conversations (id,title,created_at,updated_at) VALUES (?,?,?,?)"
    ).run(id,title ?? null,at,at);
    return this.database.db.prepare("SELECT * FROM conversations WHERE id=?").get(id);
  }

  appendConversationMessage(conversationId:string, role:string, content:string) {
    this.ensureConversation(conversationId);
    const at=now();
    const result=this.database.db.prepare(
      "INSERT INTO conversation_messages (conversation_id,role,content,created_at) VALUES (?,?,?,?)"
    ).run(conversationId,role,content,at);
    this.database.db.prepare("UPDATE conversations SET updated_at=? WHERE id=?").run(at,conversationId);
    return this.database.db.prepare("SELECT * FROM conversation_messages WHERE id=?").get(result.lastInsertRowid);
  }

  conversationMessages(conversationId:string, limit=30) {
    return this.database.db.prepare(
      "SELECT role,content,created_at FROM conversation_messages WHERE conversation_id=? ORDER BY id DESC LIMIT ?"
    ).all(conversationId,limit).reverse();
  }

  listConversations(limit=50) {
    return this.database.db.prepare(
      "SELECT * FROM conversations ORDER BY updated_at DESC LIMIT ?"
    ).all(limit);
  }

  remember(category:string,key:string,value:string) {
    const at=now();
    this.database.db.prepare(
      `INSERT INTO memories (category,key,value,created_at,updated_at)
       VALUES (?,?,?,?,?)
       ON CONFLICT(category,key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`
    ).run(category,key,value,at,at);
    return this.database.db.prepare(
      "SELECT * FROM memories WHERE category=? AND key=?"
    ).get(category,key);
  }

  searchMemories(query:string,category?:string,limit=20) {
    const like=`%${query}%`;
    if(category){
      return this.database.db.prepare(
        "SELECT * FROM memories WHERE category=? AND (key LIKE ? OR value LIKE ?) ORDER BY updated_at DESC LIMIT ?"
      ).all(category,like,like,limit);
    }
    return this.database.db.prepare(
      "SELECT * FROM memories WHERE key LIKE ? OR value LIKE ? ORDER BY updated_at DESC LIMIT ?"
    ).all(like,like,limit);
  }

  listMemories(category?:string,limit=100) {
    if(category) return this.database.db.prepare(
      "SELECT * FROM memories WHERE category=? ORDER BY updated_at DESC LIMIT ?"
    ).all(category,limit);
    return this.database.db.prepare(
      "SELECT * FROM memories ORDER BY updated_at DESC LIMIT ?"
    ).all(limit);
  }

  forgetMemory(id:number) {
    return this.database.db.prepare("DELETE FROM memories WHERE id=?").run(id).changes>0;
  }

  createNote(title: string, body = "", tags: string[] = []) {
    const at = now();
    const result = this.database.db
      .prepare("INSERT INTO notes (title,body,tags,created_at,updated_at) VALUES (?,?,?,?,?)")
      .run(title, body, JSON.stringify(tags), at, at);
    return this.getNote(Number(result.lastInsertRowid));
  }

  getNote(id: number) {
    return this.database.db.prepare("SELECT * FROM notes WHERE id=?").get(id);
  }

  listNotes() {
    return this.database.db.prepare("SELECT * FROM notes ORDER BY pinned DESC, updated_at DESC").all();
  }

  deleteNote(id: number) {
    return this.database.db.prepare("DELETE FROM notes WHERE id=?").run(id).changes > 0;
  }

  updateNote(id: number, changes: NoteChanges) {
    const note = this.getNote(id) as { title: string; body: string; tags: string; pinned: number } | undefined;
    if (!note) return undefined;
    let tags = changes.tags ?? parseTags(note.tags);
    if (changes.addTags) tags = [...tags, ...changes.addTags];
    if (changes.removeTags) {
      const remove = new Set(changes.removeTags.map((tag) => tag.trim().replace(/^#/, "").toLowerCase()));
      tags = tags.filter((tag) => !remove.has(tag.trim().replace(/^#/, "").toLowerCase()));
    }
    // One copy of each tag, whatever its case.
    tags = [...new Map(tags.map((tag) => tag.trim().replace(/^#/, "")).filter(Boolean).map((tag) => [tag.toLowerCase(), tag])).values()];
    let body = changes.body ?? note.body;
    if (changes.append) body = body ? `${body}\n${changes.append}` : changes.append;
    const pinned = changes.pinned === undefined ? note.pinned : changes.pinned ? 1 : 0;
    this.database.db
      .prepare("UPDATE notes SET title=?,body=?,tags=?,pinned=?,updated_at=? WHERE id=?")
      .run(changes.title ?? note.title, body, JSON.stringify(tags), pinned, now(), id);
    return this.getNote(id);
  }

  searchNotes(filter: { query?: string; tag?: string; pinnedOnly?: boolean } = {}) {
    const like = `%${filter.query ?? ""}%`;
    const rows = this.database.db.prepare(
      `SELECT * FROM notes WHERE (title LIKE ? OR body LIKE ?) ${filter.pinnedOnly ? "AND pinned=1" : ""}
       ORDER BY pinned DESC, updated_at DESC`
    ).all(like, like) as Array<{ tags: string }>;
    if (!filter.tag) return rows;
    const tag = filter.tag.trim().replace(/^#/, "").toLowerCase();
    return rows.filter((row) => parseTags(row.tags).some((item) => item.toLowerCase() === tag));
  }

  /** Every note (or those with a tag) as one Markdown document. Note bodies are kept as written. */
  exportNotesMarkdown(tag?: string) {
    const notes = this.searchNotes({ tag }) as Array<{ title: string; body: string; tags: string; pinned: number; updated_at: string }>;
    const parts = ["# Notes", "", `Exported ${now()}${tag ? `, tagged ${tag}` : ""}. ${notes.length} note${notes.length === 1 ? "" : "s"}.`];
    for (const note of notes) {
      const tags = parseTags(note.tags);
      parts.push("", `## ${note.title}${note.pinned ? " (pinned)" : ""}`, "");
      if (tags.length) parts.push(`Tags: ${tags.map((item) => `#${item}`).join(" ")}  `);
      parts.push(`Updated ${note.updated_at}`);
      if (note.body.trim()) parts.push("", note.body.trim());
    }
    return `${parts.join("\n")}\n`;
  }

  ensureList(name: string) {
    const existing = this.database.db.prepare("SELECT * FROM lists WHERE name=?").get(name);
    if (existing) return existing;
    const result = this.database.db
      .prepare("INSERT INTO lists (name,created_at) VALUES (?,?)")
      .run(name, now());
    return this.database.db.prepare("SELECT * FROM lists WHERE id=?").get(result.lastInsertRowid);
  }

  addListItem(listName: string, text: string) {
    const list = this.ensureList(listName) as { id: number };
    const result = this.database.db
      .prepare("INSERT INTO list_items (list_id,text,created_at) VALUES (?,?,?)")
      .run(list.id, text, now());
    return this.database.db.prepare("SELECT * FROM list_items WHERE id=?").get(result.lastInsertRowid);
  }

  getList(listName: string) {
    const list = this.database.db.prepare("SELECT * FROM lists WHERE name=?").get(listName) as { id:number } | undefined;
    if (!list) return { name: listName, items: [] };
    const items = this.database.db.prepare("SELECT * FROM list_items WHERE list_id=? ORDER BY id").all(list.id);
    return { ...list, items };
  }

  checkListItem(id: number, checked: boolean) {
    return this.database.db.prepare("UPDATE list_items SET checked=? WHERE id=?").run(checked ? 1 : 0, id).changes > 0;
  }

  clearChecked(listName: string) {
    const list = this.database.db.prepare("SELECT id FROM lists WHERE name=?").get(listName) as {id:number}|undefined;
    if (!list) return 0;
    return this.database.db.prepare("DELETE FROM list_items WHERE list_id=? AND checked=1").run(list.id).changes;
  }

  listLists() {
    return this.database.db.prepare(
      `SELECT l.id, l.name, COUNT(i.id) AS items, COALESCE(SUM(i.checked),0) AS checked
       FROM lists l LEFT JOIN list_items i ON i.list_id=l.id
       GROUP BY l.id ORDER BY l.name COLLATE NOCASE`
    ).all();
  }

  /** Removes an item by ID, or the first whose text matches (exactly, then in part). */
  removeListItem(listName: string, item: number | string) {
    const list = this.database.db.prepare("SELECT id FROM lists WHERE name=?").get(listName) as { id: number } | undefined;
    if (!list) return undefined;
    const db = this.database.db;
    const row = (typeof item === "number"
      ? db.prepare("SELECT * FROM list_items WHERE list_id=? AND id=?").get(list.id, item)
      : db.prepare("SELECT * FROM list_items WHERE list_id=? AND lower(text)=lower(?) ORDER BY checked, id LIMIT 1").get(list.id, item.trim())
        ?? db.prepare("SELECT * FROM list_items WHERE list_id=? AND text LIKE ? ORDER BY checked, id LIMIT 1").get(list.id, `%${item.trim()}%`)
    ) as { id: number } | undefined;
    if (!row) return undefined;
    db.prepare("DELETE FROM list_items WHERE id=?").run(row.id);
    return row;
  }

  deleteList(listName: string) {
    return this.database.db.prepare("DELETE FROM lists WHERE name=?").run(listName).changes > 0;
  }

  /** A list as text to paste into a message, or as a Markdown checklist. */
  listAsText(listName: string, format: "text" | "markdown" = "text", includeChecked = false) {
    const list = this.getList(listName) as { items: Array<{ text: string; checked: number }> };
    const items = list.items.filter((item) => includeChecked || !item.checked);
    if (format === "markdown") {
      const lines = items.length ? items.map((item) => `- [${item.checked ? "x" : " "}] ${item.text}`) : ["_Empty_"];
      return `${[`## ${listName}`, "", ...lines].join("\n")}\n`;
    }
    const lines = items.length ? items.map((item) => `- ${item.text}${item.checked ? " (done)" : ""}`) : ["(empty)"];
    return [`${listName}:`, ...lines].join("\n");
  }

  /** A list as one sentence, for reading aloud. Ticked items are left out. */
  listAsSpeech(listName: string) {
    const list = this.getList(listName) as { items: Array<{ text: string; checked: number }> };
    const items = list.items.filter((item) => !item.checked).map((item) => item.text);
    if (!items.length) return `Your ${listName} list is empty.`;
    const spoken = items.length === 1 ? items[0] : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
    return `Your ${listName} list has ${items.length} item${items.length === 1 ? "" : "s"}: ${spoken}.`;
  }

  createTimer(name: string, durationMs: number) {
    const createdAt = now();
    const endsAt = new Date(Date.now() + durationMs).toISOString();
    const result = this.database.db
      .prepare("INSERT INTO timers (name,duration_ms,ends_at,created_at) VALUES (?,?,?,?)")
      .run(name, durationMs, endsAt, createdAt);
    return this.database.db.prepare("SELECT * FROM timers WHERE id=?").get(result.lastInsertRowid);
  }

  listTimers() {
    return this.database.db.prepare("SELECT * FROM timers WHERE state IN ('running','paused') ORDER BY ends_at").all();
  }

  setTimerState(id:number, state:string, remainingMs:number|null = null) {
    return this.database.db.prepare("UPDATE timers SET state=?, remaining_ms=? WHERE id=?").run(state, remainingMs, id).changes > 0;
  }

  timer(id:number) {
    return this.database.db.prepare("SELECT * FROM timers WHERE id=?").get(id);
  }

  pauseTimer(id:number) {
    const timer=this.timer(id) as {state:string;ends_at:string}|undefined;
    if(!timer || timer.state!=="running") return false;
    const remaining=Math.max(0,new Date(timer.ends_at).getTime()-Date.now());
    return this.database.db.prepare(
      "UPDATE timers SET state='paused',remaining_ms=? WHERE id=?"
    ).run(remaining,id).changes>0;
  }

  resumeTimer(id:number) {
    const timer=this.timer(id) as {state:string;remaining_ms:number|null}|undefined;
    if(!timer || timer.state!=="paused") return false;
    const remaining=Math.max(0,timer.remaining_ms ?? 0);
    const endsAt=new Date(Date.now()+remaining).toISOString();
    return this.database.db.prepare(
      "UPDATE timers SET state='running',remaining_ms=NULL,ends_at=? WHERE id=?"
    ).run(endsAt,id).changes>0;
  }

  addTimerTime(id:number,deltaMs:number) {
    const timer=this.timer(id) as {state:string;remaining_ms:number|null;ends_at:string}|undefined;
    if(!timer) return false;
    if(timer.state==="paused"){
      const next=Math.max(0,(timer.remaining_ms ?? 0)+deltaMs);
      return this.database.db.prepare("UPDATE timers SET remaining_ms=? WHERE id=?").run(next,id).changes>0;
    }
    if(timer.state==="running"){
      const next=new Date(Math.max(Date.now(),new Date(timer.ends_at).getTime()+deltaMs)).toISOString();
      return this.database.db.prepare("UPDATE timers SET ends_at=? WHERE id=?").run(next,id).changes>0;
    }
    return false;
  }

  cancelTimer(id:number) {
    return this.database.db.prepare(
      "UPDATE timers SET state='cancelled' WHERE id=? AND state IN ('running','paused')"
    ).run(id).changes>0;
  }

  createAlarm(name: string, fireAt: string, repeatRule?: string, sound?: string) {
    const result = this.database.db
      .prepare("INSERT INTO alarms (name,fire_at,repeat_rule,sound,created_at) VALUES (?,?,?,?,?)")
      .run(name, new Date(fireAt).toISOString(), repeatRule ?? null, sound ?? null, now());
    return this.database.db.prepare("SELECT * FROM alarms WHERE id=?").get(result.lastInsertRowid);
  }

  listAlarms() {
    return this.database.db.prepare("SELECT * FROM alarms WHERE enabled=1 ORDER BY fire_at").all();
  }

  disableAlarm(id:number) {
    return this.database.db.prepare("UPDATE alarms SET enabled=0 WHERE id=?").run(id).changes > 0;
  }

  updateAlarmFireAt(id:number,fireAt:string) {
    return this.database.db.prepare("UPDATE alarms SET fire_at=? WHERE id=?").run(fireAt,id).changes>0;
  }

  deleteAlarm(id:number) {
    return this.database.db.prepare("DELETE FROM alarms WHERE id=?").run(id).changes>0;
  }

  markAlarmRang(id:number) {
    this.database.db.prepare("UPDATE alarms SET last_rang_at=?,dismissed_at=NULL WHERE id=?").run(now(),id);
  }

  /** An alarm by ID, or else the one that rang last within the hour and is not dismissed. */
  private ringingAlarm(id?:number) {
    if(id!==undefined) return this.database.db.prepare("SELECT * FROM alarms WHERE id=?").get(id) as AlarmRow|undefined;
    const since=new Date(Date.now()-60*60*1000).toISOString();
    return this.database.db.prepare(
      "SELECT * FROM alarms WHERE last_rang_at>=? AND dismissed_at IS NULL ORDER BY last_rang_at DESC LIMIT 1"
    ).get(since) as AlarmRow|undefined;
  }

  dismissAlarm(id?:number) {
    const alarm=this.ringingAlarm(id);
    if(!alarm) return undefined;
    this.database.db.prepare("UPDATE alarms SET dismissed_at=? WHERE id=?").run(now(),alarm.id);
    return alarm;
  }

  /** Stops an alarm and sets a one-off copy of it to ring again after `durationMs`. */
  snoozeAlarm(id:number|undefined,durationMs:number) {
    const alarm=this.dismissAlarm(id);
    if(!alarm) return undefined;
    const result=this.database.db.prepare(
      "INSERT INTO alarms (name,fire_at,repeat_rule,sound,snoozed_from,created_at) VALUES (?,?,NULL,?,?,?)"
    ).run(alarm.name,new Date(Date.now()+durationMs).toISOString(),alarm.sound ?? null,alarm.id,now());
    const snoozed=this.database.db.prepare("SELECT * FROM alarms WHERE id=?").get(result.lastInsertRowid) as object;
    return {...snoozed,snoozedFrom:alarm.id};
  }

  createReminder(text: string, fireAt: string, repeatRule?: string, priority = "normal") {
    const result = this.database.db
      .prepare("INSERT INTO reminders (text,fire_at,repeat_rule,priority,created_at) VALUES (?,?,?,?,?)")
      .run(text, new Date(fireAt).toISOString(), repeatRule ?? null, priority, now());
    return this.database.db.prepare("SELECT * FROM reminders WHERE id=?").get(result.lastInsertRowid);
  }

  listReminders(minPriority?:string) {
    if(!minPriority) return this.database.db.prepare("SELECT * FROM reminders WHERE completed=0 ORDER BY fire_at").all();
    return this.database.db.prepare(
      `SELECT * FROM reminders WHERE completed=0 AND ${RANK("priority")}>=? ORDER BY ${RANK("priority")} DESC, fire_at`
    ).all(priorityRank(minPriority));
  }

  setReminderPriority(id:number,priority:string) {
    return this.database.db.prepare("UPDATE reminders SET priority=? WHERE id=?").run(priority,id).changes>0;
  }

  completeReminder(id:number) {
    return this.database.db.prepare("UPDATE reminders SET completed=1 WHERE id=?").run(id).changes > 0;
  }

  updateReminderFireAt(id:number,fireAt:string) {
    return this.database.db.prepare(
      "UPDATE reminders SET fire_at=?,completed=0 WHERE id=?"
    ).run(fireAt,id).changes>0;
  }

  snoozeReminder(id:number,durationMs:number) {
    return this.updateReminderFireAt(id,new Date(Date.now()+durationMs).toISOString());
  }

  deleteReminder(id:number) {
    return this.database.db.prepare("DELETE FROM reminders WHERE id=?").run(id).changes>0;
  }

  createNotification(title:string,body:string,priority="normal",source="jarvis") {
    const result=this.database.db.prepare(
      "INSERT INTO notifications (title,body,priority,source,created_at) VALUES (?,?,?,?,?)"
    ).run(title,body,priority,source,now());
    return this.database.db.prepare("SELECT * FROM notifications WHERE id=?").get(result.lastInsertRowid);
  }

  listNotifications(limit=100, unreadOnly=false, minPriority?:string) {
    const where:string[]=[];
    const values:unknown[]=[];
    if(unreadOnly) where.push("is_read=0");
    if(minPriority){
      where.push(`${RANK("priority")}>=?`);
      values.push(priorityRank(minPriority));
    }
    return this.database.db.prepare(
      `SELECT * FROM notifications ${where.length?`WHERE ${where.join(" AND ")}`:""} ORDER BY created_at DESC LIMIT ?`
    ).all(...values,limit);
  }

  markAllNotificationsRead() {
    return this.database.db.prepare("UPDATE notifications SET is_read=1 WHERE is_read=0").run().changes;
  }

  markNotificationRead(id:number,read=true) {
    return this.database.db.prepare("UPDATE notifications SET is_read=? WHERE id=?").run(read?1:0,id).changes>0;
  }

  createRoutine(name:string, trigger:unknown, actions:unknown[], conditions:unknown[] = [], enabled=true) {
    const at=now();
    const result=this.database.db.prepare(
      "INSERT INTO routines (name,enabled,trigger_json,actions_json,conditions_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?)"
    ).run(name,enabled?1:0,JSON.stringify(trigger),JSON.stringify(actions),JSON.stringify(conditions),at,at);
    return this.getRoutine(Number(result.lastInsertRowid));
  }

  getRoutine(id:number) {
    return this.database.db.prepare("SELECT * FROM routines WHERE id=?").get(id);
  }

  listRoutines() {
    return this.database.db.prepare("SELECT * FROM routines ORDER BY name").all();
  }

  setRoutineEnabled(id:number,enabled:boolean) {
    return this.database.db.prepare("UPDATE routines SET enabled=?,updated_at=? WHERE id=?").run(enabled?1:0,now(),id).changes>0;
  }

  updateRoutine(id:number,routine:{name:string;trigger:unknown;actions:unknown[];conditions:unknown[];enabled:boolean}) {
    const changed=this.database.db.prepare(
      "UPDATE routines SET name=?,trigger_json=?,actions_json=?,conditions_json=?,enabled=?,updated_at=? WHERE id=?"
    ).run(
      routine.name,
      JSON.stringify(routine.trigger),
      JSON.stringify(routine.actions),
      JSON.stringify(routine.conditions),
      routine.enabled?1:0,
      now(),
      id
    ).changes>0;
    return changed ? this.getRoutine(id) : undefined;
  }

  deleteRoutine(id:number) {
    return this.database.db.prepare("DELETE FROM routines WHERE id=?").run(id).changes>0;
  }

  markRoutineRun(id:number) {
    this.database.db.prepare("UPDATE routines SET last_run_at=? WHERE id=?").run(now(),id);
  }

  /** Starts a routine log entry; the newest 2000 are kept. */
  startRoutineRun(routineId:number,name:string,trigger:string,startStep:number):number {
    const result=this.database.db.prepare(
      "INSERT INTO routine_runs (routine_id,name,trigger,start_step,status,started_at) VALUES (?,?,?,?,'running',?)"
    ).run(routineId,name,trigger,startStep,now());
    const id=Number(result.lastInsertRowid);
    this.database.db.prepare("DELETE FROM routine_runs WHERE id<=?").run(id-2000);
    return id;
  }

  finishRoutineRun(runId:number,status:string,results:unknown[],error?:string) {
    let json:string;
    try{
      json=JSON.stringify(results ?? []);
    }catch{
      json="[]";
    }
    if(json.length>20000) json=JSON.stringify({truncated:true,preview:json.slice(0,20000)});
    this.database.db.prepare(
      "UPDATE routine_runs SET status=?,results_json=?,error=?,finished_at=? WHERE id=?"
    ).run(status,json,error ?? null,now(),runId);
  }

  listRoutineRuns(routineId?:number,limit=50) {
    const rows=(routineId===undefined
      ? this.database.db.prepare("SELECT * FROM routine_runs ORDER BY id DESC LIMIT ?").all(limit)
      : this.database.db.prepare("SELECT * FROM routine_runs WHERE routine_id=? ORDER BY id DESC LIMIT ?").all(routineId,limit)
    ) as Array<Record<string,unknown> & {results_json:string|null}>;
    return rows.map(({results_json,...row})=>({...row,results:results_json?JSON.parse(results_json):null}));
  }

  dueTimers() {
    return this.database.db.prepare("SELECT * FROM timers WHERE state='running' AND ends_at<=?").all(now());
  }

  dueAlarms() {
    return this.database.db.prepare("SELECT * FROM alarms WHERE enabled=1 AND fire_at<=?").all(now());
  }

  dueReminders() {
    return this.database.db.prepare("SELECT * FROM reminders WHERE completed=0 AND fire_at<=?").all(now());
  }

  audit(actor:string, action:string, detail:unknown={}) {
    this.database.db.prepare("INSERT INTO audit_log (at,actor,action,detail_json) VALUES (?,?,?,?)")
      .run(now(), actor, action, JSON.stringify(detail));
  }

  listAudit(limit=200,actor?:string,action?:string) {
    const clauses:string[]=[];
    const values:unknown[]=[];

    if(actor){
      clauses.push("actor=?");
      values.push(actor);
    }
    if(action){
      clauses.push("action LIKE ?");
      values.push(`%${action}%`);
    }

    const where=clauses.length?`WHERE ${clauses.join(" AND ")}`:"";
    const rows=this.database.db.prepare(
      `SELECT * FROM audit_log ${where} ORDER BY id DESC LIMIT ?`
    ).all(...values,limit) as Array<{
      id:number;at:string;actor:string;action:string;detail_json:string;
    }>;

    return rows.map((row)=>({
      id:row.id,
      at:row.at,
      actor:row.actor,
      action:row.action,
      detail:JSON.parse(row.detail_json)
    }));
  }
}
