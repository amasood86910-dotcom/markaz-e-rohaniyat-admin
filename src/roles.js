'use strict';
// Role-based access control. A role is a fixed set of permissions; routes ask for a permission, never for a role name.
const P = { read: 'See drafts, previews, versions, media', edit: 'Edit drafts, upload media, bulk upload, AI text extraction', publish: 'Publish to the app, rollback, delete media/files, library import, backup', premium: 'Change the Premium/security switches', accounts: 'Manage app accounts, premium and premium codes', audit: 'Read the audit log and email log', users: 'Create admin users, change roles, reset passwords and 2-step', settings: 'Server settings tests (email test)' };
const ALL = Object.keys(P);
const ROLES = {
  super_admin: { label: 'Super Admin', info: 'Everything, including admin users and settings', perms: ALL },
  admin: { label: 'Admin', info: 'Everything except creating admin users and server settings', perms: ['read', 'edit', 'publish', 'premium', 'accounts', 'audit'] },
  content_manager: { label: 'Content Manager', info: 'Edits and publishes content', perms: ['read', 'edit', 'publish'] },
  editor: { label: 'Editor', info: 'Edits drafts; cannot publish', perms: ['read', 'edit'] },
  reviewer: { label: 'Reviewer', info: 'Read only: checks drafts and previews', perms: ['read'] },
  support: { label: 'Support Staff', info: 'Helps users: accounts and premium codes; content is read only', perms: ['read', 'accounts'] },
};
const LEGACY = { owner: 'super_admin', publisher: 'content_manager' };
const norm = (r) => LEGACY[r] || r;
const valid = (r) => Object.prototype.hasOwnProperty.call(ROLES, norm(r));
const can = (role, perm) => !!ROLES[norm(role)] && ROLES[norm(role)].perms.includes(perm);
const perms = (role) => (ROLES[norm(role)] ? ROLES[norm(role)].perms.slice() : []);
// route permission for the legacy 'need' strings used by the route table
function need(level, method, pathname) {
  if (level === 'editor') return method === 'GET' ? 'read' : 'edit';
  if (level === 'publisher') return 'publish';
  if (/^\/api\/users/.test(pathname)) return 'users';
  if (/^\/api\/(audit|email-log)/.test(pathname)) return 'audit';
  if (/^\/api\/accounts\/test-mail/.test(pathname)) return 'settings';
  return 'accounts';
}
module.exports = { P, ROLES, LEGACY, norm, valid, can, perms, need, ALL };
