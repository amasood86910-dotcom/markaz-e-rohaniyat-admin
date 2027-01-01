'use strict';
// Role-based access control. A role is a fixed set of permissions; routes ask for a permission, never for a role name.
const P = { profiles: 'Member profiles: see, filter and export the personal, education and religious-education details members saved (every view and export is logged)', kidsreview: 'Kids review: see the progress parents chose to share (read only, every view is logged) and manage the parent-child link', aichat: 'Islamic AI Q&A: settings, sources, questions asked (verifying a source also needs the approve permission)', teach: 'Academy teacher: create and edit own courses and lessons, send own lessons for scholarly review, see own students', academy: 'Create and edit Academy courses and lessons, send lessons for scholarly review, publish approved lessons, see enrolled students', media: 'Manage live sessions and media links shown in the app', events: 'Create, edit, publish and cancel Mehfil / events and see who registered', appt: 'See and manage appointment requests from app users (confirm, change, decline)', ifta: 'Answer and manage Islamic Q&A (Dar-ul-Ifta) questions from app users', read: 'See drafts, previews, versions, media', edit: 'Edit drafts, upload media, bulk upload, AI text extraction', publish: 'Publish to the app, rollback, delete media/files, library import, backup', premium: 'Change the Premium/security switches', accounts: 'Manage app accounts, premium and premium codes', audit: 'Read the audit log and email log', users: 'Create admin users, change roles, reset passwords and 2-step', settings: 'Server settings tests (email test)', approve: 'Verify or reject Islamic content (human reviewer / scholar only)', export: 'Export content and reports (Excel / CSV)', notify: 'Send and manage notifications', donations: 'Manage donation records and receipts' };
const ALL = Object.keys(P);
const ROLES = {
  super_admin: { label: 'Super Admin', info: 'Everything, including admin users and settings', perms: ALL },
  admin: { label: 'Admin', info: 'Everything except creating admin users, server settings and Islamic verification', perms: ['read', 'edit', 'publish', 'premium', 'accounts', 'audit', 'export', 'notify', 'donations', 'ifta', 'appt', 'events', 'media', 'academy', 'teach', 'aichat'] },
  content_manager: { label: 'Content Manager', info: 'Edits and publishes content', perms: ['read', 'edit', 'publish', 'export'] },
  editor: { label: 'Editor', info: 'Edits drafts; cannot publish', perms: ['read', 'edit'] },
  reviewer: { label: 'Reviewer', info: 'Read only: checks drafts and previews', perms: ['read'] },
  islamic_reviewer: { label: 'Islamic Reviewer', info: 'Reads drafts and verifies / rejects Islamic content; cannot edit or publish', perms: ['read', 'approve'] },
  mufti: { label: 'Mufti / Scholar', info: 'Final scholarly review: verifies / rejects Islamic content, may edit the text under review', perms: ['read', 'edit', 'approve', 'export', 'ifta', 'aichat'] },
  teacher: { label: 'Teacher', info: 'Academy: writes own courses and lessons and sends lessons for scholarly review; cannot publish, approve or see other teachers’ work', perms: ['read', 'teach'] },
  media_manager: { label: 'Media Manager', info: 'Adds and manages live sessions and media links', perms: ['read', 'media'] },
  event_manager: { label: 'Event Manager', info: 'Creates and manages Mehfil / events and registrations', perms: ['read', 'events'] },
  appointment_manager: { label: 'Appointment Manager', info: 'Handles appointment requests: confirm, change time, decline', perms: ['read', 'appt'] },
  notification_manager: { label: 'Notification Manager', info: 'Prepares and sends notifications (when enabled)', perms: ['read', 'notify'] },
  donation_manager: { label: 'Donation Manager', info: 'Manages donation records and receipts (when enabled)', perms: ['read', 'donations', 'export'] },
  read_only: { label: 'Read Only Admin', info: 'Can look at everything, change nothing', perms: ['read'] },
  support: { label: 'Support Staff', info: 'Helps users: accounts and premium codes; content is read only', perms: ['read', 'accounts'] },
};
const LEGACY = { owner: 'super_admin', publisher: 'content_manager' };
const norm = (r) => LEGACY[r] || r;
const valid = (r) => Object.prototype.hasOwnProperty.call(ROLES, norm(r));
const can = (role, perm) => !!ROLES[norm(role)] && ROLES[norm(role)].perms.includes(perm);
const perms = (role) => (ROLES[norm(role)] ? ROLES[norm(role)].perms.slice() : []);
// route permission for the legacy 'need' strings used by the route table
function need(level, method, pathname) {
  if (/^\/api\/cms\/export/.test(pathname)) return 'export';
  if (level === 'editor') return method === 'GET' ? 'read' : 'edit';
  if (level === 'publisher') return 'publish';
  if (/^\/api\/academy\/(lessons|quizzes)\/[^/]+\/(approve|reject)/.test(pathname)) return 'approve';
  if (/^\/api\/academy\/(lessons|quizzes|assignments)\/[^/]+\/(publish|unpublish)/.test(pathname)) return 'academy';
  if (/^\/api\/academy\/(courses\/[^/]+\/fees?(\/|$)|pays\/)/.test(pathname)) return 'academy'; // money: Admin only, reading too (names, phone numbers, amounts)
  if (method !== 'GET' && /^\/api\/academy\/(courses\/[^/]+\/certs|certs\/)/.test(pathname)) return 'academy'; // issuing / revoking a certificate: Admin only
  if (/^\/api\/academy\/(courses\/[^/]+\/(students|results|certs|live)|assignments\/[^/]+\/submissions|live\/[^/]+\/attendance)/.test(pathname)) return 'teach'; // names and phone numbers: own course only (checked in the route)
  if (method === 'DELETE' && /^\/api\/academy\/courses\/[^/]+$/.test(pathname)) return 'academy';
  if (/^\/api\/academy/.test(pathname)) return method === 'GET' ? 'read' : 'teach';
  if (/^\/api\/ifta/.test(pathname)) return 'ifta';
  if (/^\/api\/aichat/.test(pathname)) return 'aichat';
  if (/^\/api\/accounts\/(profiles|[^/]+\/(profile|picture))/.test(pathname)) return 'profiles'; // members' profile details: Super Admin only by default
  if (/^\/api\/kids\/(accounts|shared)/.test(pathname)) return 'kidsreview'; // children's progress shared by parents: Super Admin only by default
  if (/^\/api\/payments/.test(pathname)) return 'premium'; // money: approving or rejecting a payment and seeing receipts
  if (/^\/api\/appt/.test(pathname)) return 'appt';
  if (/^\/api\/events/.test(pathname)) return 'events';
  if (/^\/api\/live/.test(pathname)) return 'media';
  if (/^\/api\/donations\/export/.test(pathname)) return 'export'; // donation records: the register needs donations, exporting it also needs export
  if (/^\/api\/donations/.test(pathname)) return 'donations';
  if (/^\/api\/notify\/(broadcast|reminders|sent)/.test(pathname)) return 'notify';
  if (/^\/api\/storage\//.test(pathname)) return 'settings'; // moving file labels between copy names: Super Admin only
  if (/^\/api\/(users|security)/.test(pathname)) return 'users';
  if (/^\/api\/(audit|email-log)/.test(pathname)) return 'audit';
  if (/^\/api\/accounts\/test-mail/.test(pathname)) return 'settings';
  return 'accounts';
}
module.exports = { P, ROLES, LEGACY, norm, valid, can, perms, need, ALL };
