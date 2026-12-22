/**
 * JANET bridge: lets your own JANET reach your own Calendar, Drive, Docs and Gmail drafts.
 * Contains no secret. The first JANET that pairs stores its key; every later call needs it.
 * There is no code here that sends, deletes or trashes mail or files. It can delete a calendar event.
 * To pair again from scratch: Project Settings > Script properties > delete JANET_KEY.
 */
var KEY = 'JANET_KEY';

function doGet() {
  return out_({ ok: true, app: 'janet-bridge' });
}

function doPost(e) {
  try {
    var b = JSON.parse(e.postData.contents);
    var store = PropertiesService.getScriptProperties();
    var saved = store.getProperty(KEY);
    if (!b.key || String(b.key).length < 32) return out_({ ok: false, error: 'denied' });
    if (b.action === 'pair') {
      if (saved && saved !== b.key) return out_({ ok: false, error: 'paired' });
      store.setProperty(KEY, b.key);
      return out_({ ok: true, email: Session.getEffectiveUser().getEmail() });
    }
    if (saved !== b.key) return out_({ ok: false, error: 'denied' });
    return out_({ ok: true, data: run_(b) });
  } catch (err) {
    return out_({ ok: false, error: String((err && err.message) || err) });
  }
}

function run_(b) {
  var cal = CalendarApp.getDefaultCalendar();
  if (b.action === 'events') {
    return cal.getEvents(new Date(b.from), new Date(b.to)).slice(0, 50).map(event_);
  }
  if (b.action === 'addEvent') {
    var ev = cal.createEvent(b.title, new Date(b.start), new Date(b.end));
    ev.removeAllReminders();
    (b.minutes || []).forEach(function (m) { ev.addPopupReminder(m); });
    return event_(ev);
  }
  if (b.action === 'updateEvent' || b.action === 'deleteEvent') {
    var found = cal.getEventById(b.id);
    if (!found) throw new Error('Không thấy lịch này trên Google Calendar.');
    // A repeating event shares one id across its dates; changing it here could change them all.
    if (found.isRecurringEvent()) throw new Error('Đây là lịch lặp lại, sửa trên Google Calendar để không đổi nhầm cả chuỗi.');
    if (b.action === 'deleteEvent') { found.deleteEvent(); return {}; }
    if (b.title) found.setTitle(b.title);
    if (b.start) {
      var length = b.end ? new Date(b.end) - new Date(b.start) : found.getEndTime() - found.getStartTime();
      found.setTime(new Date(b.start), new Date(new Date(b.start).getTime() + length));
    }
    return event_(found);
  }
  if (b.action === 'search') {
    var q = String(b.q).replace(/["\\']/g, ' ');
    var it = DriveApp.searchFiles('fullText contains "' + q + '" and trashed = false');
    var files = [];
    while (it.hasNext() && files.length < 8) {
      var f = it.next();
      files.push({ id: f.getId(), name: f.getName(), webViewLink: f.getUrl() });
    }
    return files;
  }
  if (b.action === 'doc') {
    var doc = DocumentApp.create(b.name);
    doc.getBody().setText(b.text);
    return { url: doc.getUrl() };
  }
  if (b.action === 'draft') {
    GmailApp.createDraft(b.to || '', b.subject, b.text);
    return {};
  }
  throw new Error('Lệnh không được hỗ trợ.');
}

function event_(ev) {
  var all = ev.isAllDayEvent();
  var day = function (d) { return Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd'); };
  return {
    id: ev.getId(),
    summary: ev.getTitle(),
    start: all ? { date: day(ev.getAllDayStartDate()) } : { dateTime: ev.getStartTime().toISOString() },
    end: all ? { date: day(ev.getAllDayEndDate()) } : { dateTime: ev.getEndTime().toISOString() }
  };
}

function out_(v) {
  return ContentService.createTextOutput(JSON.stringify(v)).setMimeType(ContentService.MimeType.JSON);
}
