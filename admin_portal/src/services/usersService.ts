import { supabase } from '../lib/supabase';
import type { TeamUser } from '../types/crm';

export const usersService = {
  async syncAuthCredentials(email: string, password: string, fullName?: string): Promise<void> {
    const cleanEmail = email.trim().toLowerCase();
    const cleanPassword = password.trim();
    if (!cleanEmail || !cleanPassword) return;

    // Admin-only database function: creates/updates the Supabase Auth login (bcrypt-hashed).
    // The team member row must already exist. Plaintext passwords are never stored.
    void fullName;
    const { data, error } = await supabase.rpc('admin_set_user_password', {
      target_email: cleanEmail,
      new_password: cleanPassword,
    });
    if (error) throw new Error(error.message);
    if (!data?.success) throw new Error(data?.error || 'Could not set the login password.');
  },

  async fetchUsers(): Promise<TeamUser[]> {
    try {
      const { data, error } = await supabase
        .from('team_users')
        .select(
          'id,user_code,first_name,last_name,mobile,email,role,reporting_head,location_tracking,is_active,created_at,last_login,device_info,last_location,permissions,designation,upteams_id,' +
            'date_of_birth,office_ids,checkin_radius,punchin_radius,location_interval,location_accuracy,attendance_fields,photo_url'
        )
        .order('user_code', { ascending: true });

      // never fall back to sample people: a new company must see only its own users
      if (error || !data) {
        const local = localStorage.getItem('myteams_users');
        return local ? JSON.parse(local) : [];
      }
      return data as unknown as TeamUser[];
    } catch {
      const local = localStorage.getItem('myteams_users');
      return local ? JSON.parse(local) : [];
    }
  },

  async createUser(user: Partial<TeamUser>): Promise<TeamUser> {
    const code = Math.floor(100 + Math.random() * 900).toString();
    const newUser: TeamUser = {
      id: `u-${Date.now()}`,
      user_code: code,
      first_name: user.first_name || '',
      last_name: user.last_name || '',
      mobile: user.mobile || '',
      email: user.email || '',
      role: user.role || 'Staff',
      reporting_head: user.reporting_head || 'ADMIN ADMIN',
      location_tracking: user.location_tracking ?? true,
      is_active: true,
      permissions: user.permissions,
      designation: user.designation || '',
      date_of_birth: user.date_of_birth || null,
      office_ids: user.office_ids || [],
      checkin_radius: user.checkin_radius ?? null,
      punchin_radius: user.punchin_radius ?? null,
      location_interval: user.location_interval ?? 0,
      location_accuracy: user.location_accuracy || 'low',
      attendance_fields: user.attendance_fields || [],
      created_at: new Date().toISOString(),
    };

    // 1. Persist the team member (only Admins are allowed to insert by RLS)
    const { error } = await supabase.from('team_users').insert([newUser]);
    if (error) throw new Error(`Could not add team member: ${error.message}`);

    // 2. Create their login (Supabase Auth) so web + mobile sign-in works immediately
    if (newUser.email && user.password) {
      await this.syncAuthCredentials(
        newUser.email,
        user.password,
        `${newUser.first_name} ${newUser.last_name}`.trim()
      );
    }

    const current = await this.fetchUsers();
    localStorage.setItem('myteams_users', JSON.stringify(current));
    return newUser;
  },

  async toggleTracking(id: string): Promise<void> {
    const current = await this.fetchUsers();
    const updated = current.map((u) =>
      u.id === id ? { ...u, location_tracking: !u.location_tracking } : u
    );
    localStorage.setItem('myteams_users', JSON.stringify(updated));
    try {
      const u = updated.find((x) => x.id === id);
      if (u) {
        await supabase
          .from('team_users')
          .update({ location_tracking: u.location_tracking })
          .eq('id', id);
      }
    } catch (e) {
      console.warn(e);
    }
  },

  async toggleActive(id: string): Promise<void> {
    const current = await this.fetchUsers();
    const u = current.find((x) => x.id === id);
    if (!u) return;
    // the database may refuse (user limit reached, deactivating yourself, last Admin)
    const { error } = await supabase.from('team_users').update({ is_active: !u.is_active }).eq('id', id);
    if (error) throw new Error(error.message);
    localStorage.setItem(
      'myteams_users',
      JSON.stringify(current.map((x) => (x.id === id ? { ...x, is_active: !x.is_active } : x)))
    );
  },

  async updateUser(id: string, updates: Partial<TeamUser>): Promise<TeamUser> {
    const current = await this.fetchUsers();
    let updatedUser: TeamUser | null = null;
    const updated = current.map((u) => {
      if (u.id === id) {
        updatedUser = { ...u, ...updates };
        return updatedUser;
      }
      return u;
    });

    localStorage.setItem('myteams_users', JSON.stringify(updated));

    if (updatedUser) {
      const u = updatedUser as TeamUser;
      // 1. Save profile fields (never the password)
      const { error } = await supabase
        .from('team_users')
        .update({
          first_name: u.first_name,
          last_name: u.last_name,
          mobile: u.mobile,
          email: u.email,
          role: u.role,
          reporting_head: u.reporting_head,
          location_tracking: u.location_tracking,
          is_active: u.is_active,
          permissions: u.permissions,
          designation: u.designation || '',
          date_of_birth: u.date_of_birth || null,
          office_ids: u.office_ids || [],
          checkin_radius: u.checkin_radius ?? null,
          punchin_radius: u.punchin_radius ?? null,
          location_interval: u.location_interval ?? 0,
          location_accuracy: u.location_accuracy || 'low',
          attendance_fields: u.attendance_fields || [],
        })
        .eq('id', id);
      if (error) throw new Error(`Could not update team member: ${error.message}`);

      // 2. If a new password was entered, update their Supabase Auth login
      if (updates.password) {
        await this.syncAuthCredentials(u.email, updates.password, `${u.first_name} ${u.last_name}`.trim());
      }
    }

    return updatedUser || current.find((u) => u.id === id)!;
  },

  async deleteUser(id: string): Promise<void> {
    // the database refuses deleting yourself or the company's last active Admin
    const { error } = await supabase.from('team_users').delete().eq('id', id);
    if (error) throw new Error(error.message);
    const current = await this.fetchUsers();
    localStorage.setItem('myteams_users', JSON.stringify(current.filter((u) => u.id !== id)));
  },
};
