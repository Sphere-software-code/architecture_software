// The role rules (web/access.ts): which project sections each role sees, and which changes the server lets through.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACCESS, checkProjectRequest, checkTopRequest, sectionOf } from '../web/access.ts';

const owns = (yes: boolean) => async () => yes;
const ok = async (role: string, method: string, rest: string, own = false) => (await checkProjectRequest(ACCESS[role], method, rest, owns(own))).ok;

test('paths map to the right project section', () => {
  assert.equal(sectionOf(''), '');
  assert.equal(sectionOf('tasks/4/status'), 'tasks');
  assert.equal(sectionOf('measurements'), 'rooms');
  assert.equal(sectionOf('edit'), 'edit');
  assert.equal(sectionOf('visits/3/paste'), 'visits');
});

test('owner and project lead can change every section', async () => {
  for (const role of ['principal', 'project_lead']) {
    for (const rest of ['team', 'stages', 'visits/1/paste', 'rooms', 'problems/2/status', 'tasks', 'tasks/3/status', 'tasks/3/vendors', 'vendors', 'drawings', 'edit']) {
      assert.ok(await ok(role, 'POST', rest), `${role} POST ${rest}`);
    }
  }
});

test('a site supervisor records the site and moves only their own tasks', async () => {
  assert.ok(await ok('site_supervisor', 'POST', 'visits/1/paste'));
  assert.ok(await ok('site_supervisor', 'POST', 'problems/2/status'));
  assert.ok(await ok('site_supervisor', 'POST', 'tasks/3/status', true));
  assert.equal(await ok('site_supervisor', 'POST', 'tasks/3/status', false), false, 'someone else\'s task');
  assert.equal(await ok('site_supervisor', 'POST', 'tasks'), false, 'adding a task');
  assert.equal(await ok('site_supervisor', 'POST', 'tasks/3/edit', true), false, 'editing even an own task');
  assert.equal(await ok('site_supervisor', 'POST', 'drawings'), false);
  assert.equal(await ok('site_supervisor', 'POST', 'team'), false);
  assert.equal(await ok('site_supervisor', 'POST', 'edit'), false);
  assert.equal(await ok('site_supervisor', 'POST', 'edit/status'), false, 'switching the project status');
  assert.ok(await ok('project_lead', 'POST', 'edit/status'));
  assert.equal(await ok('site_supervisor', 'GET', 'vendors'), false, 'vendors section not on their screen');
  assert.ok(await ok('site_supervisor', 'GET', 'drawings'));
});

test('a designer edits drawings but not the team or vendors', async () => {
  assert.ok(await ok('designer', 'POST', 'drawings/5/revisions'));
  assert.ok(await ok('designer', 'POST', 'visits'));
  assert.equal(await ok('designer', 'POST', 'team'), false);
  assert.equal(await ok('designer', 'POST', 'tasks/3/vendors'), false);
  assert.equal(await ok('designer', 'POST', 'stages'), false);
});

test('accounts puts vendors on tasks and only looks at the rest', async () => {
  assert.ok(await ok('accounts', 'POST', 'vendors'));
  assert.ok(await ok('accounts', 'POST', 'tasks/3/vendors'));
  assert.ok(await ok('accounts', 'POST', 'tasks/3/vendors/9/remove'));
  assert.equal(await ok('accounts', 'POST', 'tasks/3/status', false), false);
  assert.equal(await ok('accounts', 'GET', 'drawings'), false, 'drawings not on their screen');
  assert.equal(await ok('accounts', 'POST', 'visits'), false);
  const r = await checkProjectRequest(ACCESS.accounts, 'GET', 'tasks', owns(false));
  assert.deepEqual(r, { ok: true, readOnly: true });
});

test('top-level pages: people, vendors and new projects', () => {
  assert.equal(checkTopRequest(ACCESS.principal, 'POST', '/people').ok, true);
  assert.equal(checkTopRequest(ACCESS.project_lead, 'POST', '/people').ok, false);
  assert.equal(checkTopRequest(ACCESS.project_lead, 'GET', '/people').ok, true);
  assert.equal(checkTopRequest(ACCESS.site_supervisor, 'GET', '/people').ok, false);
  assert.equal(checkTopRequest(ACCESS.accounts, 'POST', '/vendors/4/trades').ok, true);
  assert.equal(checkTopRequest(ACCESS.designer, 'POST', '/vendors').ok, false);
  assert.equal(checkTopRequest(ACCESS.project_lead, 'POST', '/projects').ok, false);
  assert.equal(checkTopRequest(ACCESS.principal, 'POST', '/projects').ok, true);
});

test('to-dos: anyone may tick their own, only leads and the owner add or remove them', async () => {
  const yes = async () => true, no = async () => false;
  for (const role of ['designer', 'site_supervisor', 'accounts']) {
    assert.ok((await checkProjectRequest(ACCESS[role], 'POST', 'tasks/3/todos/7/tick', no, yes)).ok, `${role} ticks own`);
    assert.ok((await checkProjectRequest(ACCESS[role], 'POST', 'tasks/3/todos/7/untick', no, yes)).ok, `${role} unticks own`);
    assert.equal((await checkProjectRequest(ACCESS[role], 'POST', 'tasks/3/todos/7/tick', yes, no)).ok, false, `${role} someone else's`);
    assert.equal((await checkProjectRequest(ACCESS[role], 'POST', 'tasks/3/todos', yes, yes)).ok, false, `${role} adds`);
    assert.equal((await checkProjectRequest(ACCESS[role], 'POST', 'tasks/3/todos/7/remove', yes, yes)).ok, false, `${role} removes`);
  }
  for (const role of ['principal', 'project_lead']) {
    assert.ok((await checkProjectRequest(ACCESS[role], 'POST', 'tasks/3/todos', no, no)).ok);
    assert.ok((await checkProjectRequest(ACCESS[role], 'POST', 'tasks/3/todos/7/tick', no, no)).ok);
  }
});

test('giving out tasks: only the owner and project leads', async () => {
  const yes = async () => true;
  for (const role of ['designer', 'site_supervisor', 'accounts'])
    assert.equal((await checkProjectRequest(ACCESS[role], 'POST', 'tasks/3/owner', yes, yes)).ok, false, role);
  for (const role of ['principal', 'project_lead'])
    assert.ok((await checkProjectRequest(ACCESS[role], 'POST', 'tasks/3/owner', yes, yes)).ok, role);
  assert.equal((await checkProjectRequest(ACCESS.designer, 'POST', 'files', yes, yes)).ok, true, 'designers upload files');
  assert.equal((await checkProjectRequest(ACCESS.site_supervisor, 'POST', 'files', yes, yes)).ok, false, 'site supervisors only look at files');
  assert.equal((await checkProjectRequest(ACCESS.accounts, 'GET', 'files', yes, yes)).ok, false, 'files sit under Drawings, closed to accounts');
});
