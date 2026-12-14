'use strict';
// Role-based access control. A role is a fixed set of permissions; routes ask for a permission, never for a role name.
const P = { read: 'See drafts, previews, versions, media', edit: 'Edit drafts, upload media, bulk upload, AI text extraction', publish: 'Publish to the app, rollback, delete media/files, library import, backup', premium: 'Change the Premium/security switches', accounts: 'Manage app accounts, premium and premium codes', audit: 'Read the audit log and email log', users: 'Create admin users, change roles, reset passwords and 2-step', settings: 'Server settings tests (email test)', approve: 'Verify or reject Islamic content (human reviewer / scholar only)', export: 'Export content and reports (Excel / CSV)', notify: 'Send and manage notifications', donations: 'Manage donation records and receipts' };
const ALL = Object.keys(P);
const ROLES = {
  super_admin: { label: 'Super Admin', info: 'Everything, including admin users and settings', perms: ALL },
  admin: { label: 'Admin', info: 'Everything except creating admin users, server settings and Islamic verification', perms: ['read', 'edit', 'publish', 'premium', 'accounts', 'audit', 'export', 'notify', 'donations'] },
  content_manager: { label: 'Content Manager', info: 'Edits and publishes content', perms: ['read', 'edit', 'publish', 'export'] },
  editor: { label: 'Editor', info: 'Edits drafts; cannot publish', perms: ['read', 'edit'] },
  reviewer: { label: 'Reviewer', info: 'Read only: checks drafts and previews', perms: ['read'] },
  islamic_reviewer: { label: 'Islamic Reviewer', info: 'Reads drafts and verifies / rejects Islamic content; cannot edit or publish', perms: ['read', 'approve'] },
  mufti: { label: 'Mufti / Scholar', info: 'Final scholarly review: verifies / rejects Islamic content, may edit the text under review', perms: ['read', 'edit', 'approve', 'export'] },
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
  if (/^\/api\/(users|security)/.test(pathname)) return 'users';
  if (/^\/api\/(audit|email-log)/.test(pathname)) return 'audit';
  if (/^\/api\/accounts\/test-mail/.test(pathname)) return 'settings';
  return 'accounts';
}
module.exports = { P, ROLES, LEGACY, norm, valid, can, perms, need, ALL };
