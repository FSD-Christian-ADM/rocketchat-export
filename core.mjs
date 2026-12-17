import { setTimeout as delay } from 'node:timers/promises';

export class Rocket {
  constructor({url, token, userId}, fetcher = fetch) {
    const base = new URL(url);
    if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash)
      throw new Error('Enter an HTTP(S) workspace URL without credentials, query, or fragment.');
    if (!token?.trim() || !userId?.trim()) throw new Error('API token and user ID are required.');
    this.url = base.href.replace(/\/$/, '');
    this.token = token.trim(); this.userId = userId.trim(); this.fetcher = fetcher;
  }
  async get(endpoint, params = {}) {
    const url = new URL(this.url + '/api/v1/' + endpoint);
    for (const [k,v] of Object.entries(params)) url.searchParams.set(k, String(v));
    for (let attempt = 0; attempt < 5; attempt++) {
      const response = await this.fetcher(url, {
        headers: {'X-Auth-Token': this.token, 'X-User-Id': this.userId},
        redirect: 'error', signal: AbortSignal.timeout(60000)
      });
      if (response.status === 429 && attempt < 4) {
        const after = Number(response.headers.get('retry-after'));
        const reset = Number(response.headers.get('x-ratelimit-reset'));
        const wait = after > 0 ? after * 1000 : reset > Date.now() ? reset - Date.now() : 2000 * 2 ** attempt;
        await delay(Math.min(wait, 120000)); continue;
      }
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.success === false || !data) {
        const error = new Error(endpoint + ': HTTP ' + response.status + (data?.errorType ? ' (' + data.errorType + ')' : ''));
        error.status = response.status; error.errorType = data?.errorType; throw error;
      }
      return data;
    }
  }
  async pages(endpoint, key, params = {}, progress = () => {}) {
    const result = [], ids = new Set();
    let offset = 0;
    while (true) {
      const data = await this.get(endpoint, {...params, offset, count: 100});
      const items = data[key];
      if (!Array.isArray(items)) throw new Error(endpoint + ': unexpected response structure');
      if (!items.length) {
        if (Number.isFinite(data.total) && offset < data.total) throw new Error(endpoint + ': pagination ended before total');
        break;
      }
      let fresh = 0;
      for (const item of items) {
        const id = item._id || item.rid;
        if (!id) throw new Error(endpoint + ': item is missing its ID');
        if (!ids.has(id)) { ids.add(id); result.push(item); fresh++; }
      }
      if (!fresh) throw new Error(endpoint + ': pagination made no progress');
      offset += items.length; progress(result.length);
      if (Number.isFinite(data.total) && offset >= data.total) break;
      // Do not use page length: server administrators can cap count below 100.
    }
    return result;
  }
  async discover() {
    const me = await this.get('me'), warnings = [];
    const rooms = new Map(), subs = new Map();
    const merge = (items) => items.forEach(r => rooms.set(r._id, {...rooms.get(r._id), ...r}));
    try { const data = await this.get('subscriptions.get'); for (const s of data.update || []) subs.set(s.rid, s); }
    catch (e) { warnings.push(e.message); }
    try { merge((await this.get('rooms.get')).update || []); } catch (e) { warnings.push(e.message); }
    for (const [endpoint,key] of [['channels.list.joined','channels'],['groups.list','groups'],['im.list','ims']]) {
      try { merge(await this.pages(endpoint,key)); } catch(e) { warnings.push('Discovery incomplete: ' + e.message); }
    }
    // Subscription records cover hidden/closed conversations and may include archived rooms.
    for (const [id,s] of subs) if (!rooms.has(id)) rooms.set(id,{_id:id,t:s.t,name:s.name,fname:s.fname,prid:s.prid,teamId:s.teamId});
    let teams = [];
    try { teams = await this.pages('teams.list','teams'); } catch(e) { warnings.push('Team names unavailable: ' + e.message); }
    const teamNames = new Map(teams.map(t => [t._id,t.name]));
    const result = [...rooms.values()].filter(r => ['d','c','p'].includes(r.t)).map(r => {
      const s = subs.get(r._id);
      return {...r, label:r.fname || s?.fname || r.name || r.usernames?.join(', ') || r._id,
        category:r.prid ? 'Discussions' : r.t === 'd' ? 'Direct messages' : r.teamId ? 'Team chats' : r.t === 'p' ? 'Private rooms' : 'Public rooms',
        teamName:teamNames.get(r.teamId) || null};
    }).sort((a,b) => a.label.localeCompare(b.label));
    if (!result.length) throw new Error('No joined conversations found. Check credentials and API permissions.');
    return {me,rooms:result,warnings};
  }
  async conversation(room, progress = () => {}) {
    const warnings = [], messages = new Map(), snapshot = new Date().toISOString();
    const endpoint = (room.t === 'd' ? 'im' : room.t === 'p' ? 'groups' : 'channels') + '.history';
    let complete = true;
    try {
      const history = await this.pages(endpoint, 'messages', {roomId:room._id,latest:snapshot,inclusive:true,showThreadMessages:true,sort:JSON.stringify({ts:1,_id:1})}, n => progress(n + ' history messages'));
      history.forEach(m => messages.set(m._id,m));
    } catch(e) { throw new Error('Could not read full room history: ' + e.message); }
    const done = new Set(), notices = [], threadReport = [];
    const prefix = endpoint.split('.')[0];
    const keep = m => m && m._id && (!m.rid || m.rid === room._id) && !m._hidden && (!m.ts || new Date(m.ts) <= new Date(snapshot));
    const store = items => items.filter(keep).forEach(m => messages.set(m._id,m));
    // Hidden history records are not user-visible messages.
    for (const [id,m] of messages) if (!keep(m)) messages.delete(id);
    while (true) {
      const parents = [...messages.values()].flatMap(m => [m.tmid, m.tcount > 0 ? m._id : null]).filter(id => id && !done.has(id));
      if (!parents.length) break;
      for (const id of new Set(parents)) {
        done.add(id);
        let primaryError, fallbackError, fallbackUsed = false, visibleRepliesRead = false;
        try {
          store(await this.pages('chat.getThreadMessages','messages',{tmid:id,sort:JSON.stringify({ts:1,_id:1})}));
          visibleRepliesRead = true;
        } catch(e) { primaryError = e; }
        let parent = messages.get(id);
        if (!parent) {
          try {
            const data = await this.get('chat.getMessage',{msgId:id});
            if (keep(data.message)) { messages.set(id,data.message); parent = data.message; }
          } catch { /* Preserve orphan replies without inventing the original message. */ }
        }
        let replyCount = [...messages.values()].filter(m => m.tmid === id).length;
        const reported = Number.isFinite(parent?.tcount) ? parent.tcount : null;
        if (primaryError || (reported !== null && replyCount < reported)) {
          fallbackUsed = true;
          try {
            // The 8.5.1 room-message query can retrieve replies even if their parent was removed.
            const recovered = await this.pages(prefix + '.messages','messages',{roomId:room._id,query:JSON.stringify({tmid:id,_hidden:{$ne:true}}),sort:JSON.stringify({ts:1,_id:1})});
            store(recovered.filter(m => m.tmid === id));
            visibleRepliesRead = true;
          } catch(e) { fallbackError = e; }
          replyCount = [...messages.values()].filter(m => m.tmid === id).length;
        }
        const accountedFor = reported !== null && replyCount >= reported;
        const unresolved = Boolean(fallbackError) && !accountedFor;
        const notes = [];
        if (!parent) notes.push('Parent message is unavailable; accessible replies are preserved.');
        if (primaryError && !unresolved) notes.push('Replies retained using room history or the room-message fallback.');
        if (reported !== null && replyCount < reported && visibleRepliesRead && !fallbackError)
          notes.push('Server reports ' + reported + ' replies; ' + replyCount + ' accessible replies were returned. Deleted, hidden, or stale counts may explain the difference.');
        if (unresolved) {
          complete = false;
          warnings.push('Thread ' + id + ': could not verify all accessible replies. ' + (primaryError ? primaryError.message + '; ' : '') + 'Fallback: ' + fallbackError.message);
        }
        for (const note of notes) notices.push('Thread ' + id + ': ' + note);
        threadReport.push({threadId:id,reportedReplyCount:reported,exportedReplyCount:replyCount,parentAvailable:Boolean(parent),fallbackUsed,status:unresolved?'incomplete':notes.length?'available-with-notes':'complete',notes});
        progress(messages.size + ' messages; ' + done.size + ' threads checked');
      }
    }
    // A fallback can reveal more replies to a thread processed earlier.
    const replyCounts = new Map();
    for (const m of messages.values()) if (m.tmid) replyCounts.set(m.tmid,(replyCounts.get(m.tmid) || 0) + 1);
    for (const report of threadReport) report.exportedReplyCount = replyCounts.get(report.threadId) || 0;
    return {schemaVersion:1,exportedAt:new Date().toISOString(),snapshotAt:snapshot,source:this.url,
      room:cleanRoom(room),complete,warnings,notices,threadReport,
      limitations:['Only API-visible data is exported; deleted content, edit history, encrypted plaintext, and hidden records may be unavailable.',
        'Messages edited or removed during export can affect pagination. This is not a transactional snapshot.',
        'Attachment binaries and avatars are excluded. Giphy URLs are external references only.'],
      messages:[...messages.values()].sort((a,b) => String(a.ts).localeCompare(String(b.ts)) || a._id.localeCompare(b._id)).map(normalize)};
  }
}
export function cleanRoom(r) {
  const out = {};
  for (const k of ['_id','t','name','fname','label','category','teamId','teamName','teamMain','prid','archived','topic','description','usernames','uids'])
    if (r[k] !== undefined) out[k] = r[k];
  return out;
}
const mediaKey = /^(image|audio|video|thumb|file|download)(_|$)/i;
export function sanitize(value) {
  if (Array.isArray(value)) return value.map(sanitize);
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const [k,v] of Object.entries(value)) {
    if (/token|password|secret|authorization/i.test(k) || mediaKey.test(k)) continue;
    out[k] = sanitize(v);
  }
  return out;
}
export function normalize(m) {
  const {attachments=[],file,files=[],urls,md,...rest} = m;
  const quotes = attachments.filter(a => a.message_link || a.author_name && a.text).map(a => ({
    author:a.author_name || '',text:a.text || '',messageLink:a.message_link || null,ts:a.ts || null
  }));
  const omittedAttachments = [...(file ? [file] : []),...files,...attachments.filter(a => Object.keys(a).some(k => mediaKey.test(k)))].map(a => ({
    name:a.name || a.title || 'Attachment',type:a.type || a.mimeType || 'media',omitted:true
  }));
  const giphy = new Set();
  const scan = value => {
    if (typeof value === 'string') for (const s of value.match(/https?:\/\/[^\s<>"']+/g) || []) {
      try { const u = new URL(s); if (u.protocol === 'https:' && (u.hostname === 'giphy.com' || u.hostname.endsWith('.giphy.com'))) giphy.add(u.href); } catch {}
    }
    else if (Array.isArray(value)) value.forEach(scan);
    else if (value && typeof value === 'object') Object.values(value).forEach(scan);
  };
  scan(m);
  return {...sanitize(rest),quotes,omittedAttachments,giphy:[...giphy],
    richContent:attachments.filter(a => !quotes.some(q => q.messageLink && q.messageLink === a.message_link)).map(sanitize),
    links:(urls || []).map(u => ({url:u.url})),formatting:md ? sanitize(md) : undefined};
}
export function safeName(s) {
  return String(s).replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,70) || 'chat';
}
export function embeddedJSON(data) {
  return JSON.stringify(data).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
}