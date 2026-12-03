import { beforeEach, describe, expect, it } from 'vitest';
import { DemoBackend } from './demoBackend';
import { tableAccess } from './permissions';
describe('demo backend access rules', () => {
  beforeEach(() => localStorage.clear());
  it('driver phone sees its two assigned names and cannot edit trucks', async () => {
    const b = new DemoBackend();
    await b.verifyCode({ phone: '0400 000 001' }, '123456');
    expect(await b.myRole()).toBe('driver');
    expect((await b.peopleForMyPhone()).map(p => p.full_name).sort()).toEqual(['Alex Driver', 'Sam Driver']);
    await expect(b.save('trucks', { unit_no: '99' })).rejects.toThrow();
  });
  it('admin can add a login with an email and a mobile', async () => {
    const b = new DemoBackend();
    await b.verifyCode({ email: 'admin@demo.local' }, '123456');
    const saved = await b.save('app_logins', { label: 'New supervisor', email: 'sup2@demo.local', phone: '0411 111 111', role: 'supervisor' });
    expect(saved.id).toBeTruthy();
  });
  it('approved timesheet lines are locked for non-admins', async () => {
    const b = new DemoBackend();
    await b.verifyCode({ email: 'supervisor@demo.local' }, '123456');
    const line = await b.save('timesheet_lines', { status: 'approved', total_hours: 12 });
    await expect(b.save('timesheet_lines', { id: line.id, total_hours: 13 })).rejects.toThrow();
  });
  it('sends a code only to emails and mobiles set up in the portal', async () => {
    const b = new DemoBackend();
    await expect(b.sendCode({ email: ' Office@Demo.local ' })).resolves.toBeUndefined();
    await expect(b.sendCode({ phone: '0400 000 001' })).resolves.toBeUndefined();
    await expect(b.sendCode({ email: 'stranger@example.com' })).rejects.toThrow('This email is not set up for Coho Drive');
    await expect(b.sendCode({ phone: '0499 999 999' })).rejects.toThrow('This number is not set up for Coho Drive');
    await b.verifyCode({ email: 'admin@demo.local' }, '123456');
    await b.save('app_logins', { label: 'New starter', email: 'new.starter@example.com', role: 'undetermined' });
    await expect(b.sendCode({ email: 'new.starter@example.com' })).resolves.toBeUndefined();
  });
  it('crew phone numbers: codes only with a login, and only SYS.ADM can change them', async () => {
    const admin = new DemoBackend();
    await admin.verifyCode({ email: 'admin@demo.local' }, '123456');
    const wp = await admin.save('work_phones', { phone: '0400 000 077', label: 'Crew phone with no login', active: true });
    await expect(admin.sendCode({ phone: '0400 000 077' })).rejects.toThrow('This number is not set up for Coho Drive');
    const office = new DemoBackend();
    await office.verifyCode({ email: 'office@demo.local' }, '123456');
    expect((await office.list('work_phones')).some(w => w.id === wp.id)).toBe(true);
    await expect(office.save('work_phones', { id: wp.id, phone: '0400 000 078' })).rejects.toThrow();
    await expect(office.save('work_phones', { phone: '0400 000 079', label: 'Sneaky' })).rejects.toThrow();
    await expect(office.remove('work_phones', wp.id)).rejects.toThrow();
    await expect(admin.save('work_phones', { id: wp.id, label: 'Crew phone 77' })).resolves.toMatchObject({ label: 'Crew phone 77' });
  });
  it('the Admin list of crew phones is read only for office, edit for SYS.ADM', () => {
    expect(tableAccess({ people: 'edit', logins: 'hidden' }, 'work_phones')).toBe('read');
    expect(tableAccess({ people: 'edit', logins: 'edit' }, 'work_phones')).toBe('edit');
    expect(tableAccess({ people: 'edit', logins: 'hidden' }, 'people')).toBe('edit');
  });
  it('rejects the wrong demo code', async () => {
    await expect(new DemoBackend().verifyCode({ email: 'admin@demo.local' }, '000000')).rejects.toThrow();
  });
});
