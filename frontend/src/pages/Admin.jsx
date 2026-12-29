import { useEffect, useState, useMemo } from 'react';
import api, { errMsg } from '../api';
import { useAuth } from '../AuthContext';
import { useToast } from '../ToastContext';

const ALL_ROLES = ['admin', 'super_admin', 'infra', 'reporting_manager', 'team_lead', 'senior', 'junior', 'intern'];
const MANAGER_ROLES = ['team_lead', 'senior', 'junior', 'intern'];
const formatBytes = (bytes) => {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const unitIndex = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / (1024 ** unitIndex)).toFixed(1)} ${units[unitIndex]}`;
};

export default function Admin() {
  const { user } = useAuth();
  const toast = useToast();
  const isAdmin = ['admin', 'super_admin'].includes(user?.role);
  const isManager = user?.role === 'reporting_manager';

  const [activeTab, setActiveTab] = useState('users');
  const [users, setUsers] = useState([]);
  const [teams, setTeams] = useState([]);
  const [policies, setPolicies] = useState([]);
  const [settings, setSettings] = useState(null);
  const [storageQuotaGb, setStorageQuotaGb] = useState('1');
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [activities, setActivities] = useState([]);
  const [teamName, setTeamName] = useState('');
  const [newRoleName, setNewRoleName] = useState('');
  const [roleSaving, setRoleSaving] = useState(false);
  const [editingTeam, setEditingTeam] = useState(null);
  const [teamEditName, setTeamEditName] = useState('');
  const [teamEditSaving, setTeamEditSaving] = useState(false);
  const [teamDeleteSaving, setTeamDeleteSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [passwordResetUser, setPasswordResetUser] = useState(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordResetSaving, setPasswordResetSaving] = useState(false);

  // Filters
  const [userSearch, setUserSearch] = useState('');
  const [userStatusFilter, setUserStatusFilter] = useState('all');
  const [userTeamFilter, setUserTeamFilter] = useState('all');
  const [activitySearch, setActivitySearch] = useState('');
  const [activityActionFilter, setActivityActionFilter] = useState('all');

  // Confirmation modal state
  const [confirmModal, setConfirmModal] = useState(null);

  const loadData = () => {
    setLoading(true);
    const promises = [
      api.get('/users').then((r) => setUsers(r.data)),
      api.get('/teams').then((r) => setTeams(r.data)),
      api.get('/activity').then((r) => {
        const data = r.data;
        setActivities(Array.isArray(data) ? data : Array.isArray(data?.activities) ? data.activities : []);
      }),
    ];

    if (isAdmin) {
      promises.push(api.get('/policies').then((r) => setPolicies(r.data)));
      promises.push(api.get('/settings').then((r) => {
        setSettings(r.data);
        setStorageQuotaGb(String(r.data.userStorageLimitBytes / (1024 ** 3)));
      }));
    }

    Promise.all(promises)
      .catch((e) => toast.error(errMsg(e)))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadData();
  }, [isAdmin]);

  const updateUser = async (id, patch, username) => {
    try {
      await api.patch(`/users/${id}`, patch);
      toast.success(`Updated ${username || 'user'}`);
      loadData();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  const openPasswordReset = (target) => {
    setPasswordResetUser(target);
    setNewPassword('');
    setConfirmPassword('');
  };

  const closePasswordReset = () => {
    setPasswordResetUser(null);
    setNewPassword('');
    setConfirmPassword('');
  };

  const resetUserPassword = async (e) => {
    e.preventDefault();
    if (!passwordResetUser || passwordResetSaving) return;
    if (newPassword !== confirmPassword) {
      toast.error('The passwords do not match');
      return;
    }

    setPasswordResetSaving(true);
    try {
      await api.patch(`/users/${passwordResetUser.id}/password`, { password: newPassword });
      toast.success(`Password reset for ${passwordResetUser.username}`);
      closePasswordReset();
    } catch (error) {
      toast.error(errMsg(error));
    } finally {
      setPasswordResetSaving(false);
    }
  };

  const setPolicy = async (role, max_access) => {
    try {
      await api.put(`/policies/${role}`, { max_access });
      toast.success(`Updated policy for ${role.replace(/_/g, ' ')}`);
      loadData();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  const addRole = async (e) => {
    e.preventDefault();
    const role = newRoleName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (!role) return;
    setRoleSaving(true);
    try {
      await api.post('/policies', { role, max_access: 'read' });
      toast.success(`Added role "${role.replace(/_/g, ' ')}"`);
      setNewRoleName('');
      loadData();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setRoleSaving(false);
    }
  };

  const saveSettings = async (updates) => {
    setSettingsSaving(true);
    try {
      const { data } = await api.put('/settings', { ...settings, ...updates });
      setSettings(data);
      setStorageQuotaGb(String(data.userStorageLimitBytes / (1024 ** 3)));
      toast.success('System settings saved');
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setSettingsSaving(false);
    }
  };

  const saveStorageQuota = (e) => {
    e.preventDefault();
    const gb = Number(storageQuotaGb);
    const bytes = Math.round(gb * (1024 ** 3));
    if (!Number.isFinite(gb) || gb < 0 || !Number.isSafeInteger(bytes)) {
      toast.error('Enter a valid storage limit in GB');
      return;
    }
    saveSettings({ userStorageLimitBytes: bytes });
  };

  const addTeam = async (e) => {
    e.preventDefault();
    if (!teamName.trim()) return;
    try {
      await api.post('/teams', { name: teamName.trim() });
      toast.success(`Team "${teamName.trim()}" created successfully`);
      setTeamName('');
      loadData();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  const saveTeamName = async (e) => {
    e.preventDefault();
    if (!editingTeam || !teamEditName.trim()) return;
    setTeamEditSaving(true);
    try {
      await api.patch(`/teams/${editingTeam.id}`, { name: teamEditName.trim() });
      toast.success('Team renamed');
      setEditingTeam(null);
      loadData();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setTeamEditSaving(false);
    }
  };

  const deleteTeam = async (team) => {
    setTeamDeleteSaving(true);
    try {
      await api.delete(`/teams/${team.id}`);
      toast.success(`Team "${team.name}" deleted`);
      setConfirmModal(null);
      loadData();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setTeamDeleteSaving(false);
    }
  };

  const deleteActivity = async (id) => {
    try {
      await api.delete(`/activity/${id}`);
      toast.success('Activity log removed');
      loadData();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  const clearAllActivity = async () => {
    try {
      await api.post('/activity/clear');
      toast.success('All activity logs cleared');
      setConfirmModal(null);
      loadData();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  // Filtered Users
  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      const matchSearch =
        !userSearch ||
        u.username.toLowerCase().includes(userSearch.toLowerCase()) ||
        u.email.toLowerCase().includes(userSearch.toLowerCase());
      const matchStatus = userStatusFilter === 'all' || u.status === userStatusFilter;
      const matchTeam =
        userTeamFilter === 'all' || String(u.team_id) === String(userTeamFilter);
      return matchSearch && matchStatus && matchTeam;
    });
  }, [users, userSearch, userStatusFilter, userTeamFilter]);

  // Filtered Activities
  const filteredActivities = useMemo(() => {
    return activities.filter((a) => {
      const matchSearch =
        !activitySearch ||
        (a.username && a.username.toLowerCase().includes(activitySearch.toLowerCase())) ||
        (a.action && a.action.toLowerCase().includes(activitySearch.toLowerCase())) ||
        (a.detail && a.detail.toLowerCase().includes(activitySearch.toLowerCase()));
      const matchAction =
        activityActionFilter === 'all' || a.action === activityActionFilter;
      return matchSearch && matchAction;
    });
  }, [activities, activitySearch, activityActionFilter]);

  // Unique actions list for filter dropdown
  const uniqueActions = useMemo(() => {
    const set = new Set(activities.map((a) => a.action).filter(Boolean));
    return Array.from(set).sort();
  }, [activities]);

  const managerTeamName = useMemo(() => {
    if (!isManager) return '';
    const team = teams.find((t) => t.id === user?.team_id);
    return team ? team.name : 'Your Group';
  }, [isManager, teams, user]);

  return (
    <div className="admin-page">
      <div className="card admin-header">
        <div>
          <h2>
            {isAdmin ? '🛡️ Admin Panel & Activity Management' : `👥 Group Management: ${managerTeamName}`}
          </h2>
          <p className="subtitle">
            {isAdmin
              ? 'Manage users, teams, permissions, role policies, and track all system activities.'
              : `Manage members and view file activity for ${managerTeamName}.`}
          </p>
        </div>
        <button className="btn-secondary" onClick={loadData} disabled={loading}>
          {loading ? 'Refreshing…' : '↻ Refresh'}
        </button>
      </div>

      {/* Tabs */}
      <div className="tab-bar">
        <button
          className={`tab-btn ${activeTab === 'users' ? 'active' : ''}`}
          onClick={() => setActiveTab('users')}
        >
          👤 Users ({users.length})
        </button>
        <button
          className={`tab-btn ${activeTab === 'activity' ? 'active' : ''}`}
          onClick={() => setActiveTab('activity')}
        >
          📜 Activity Logs ({activities.length})
        </button>
        {isAdmin && (
          <>
            <button
              className={`tab-btn ${activeTab === 'policies' ? 'active' : ''}`}
              onClick={() => setActiveTab('policies')}
            >
              ⚙️ Roles & Permissions
            </button>
            <button
              className={`tab-btn ${activeTab === 'teams' ? 'active' : ''}`}
              onClick={() => setActiveTab('teams')}
            >
              🏢 Teams ({teams.length})
            </button>
            <button
              className={`tab-btn ${activeTab === 'settings' ? 'active' : ''}`}
              onClick={() => setActiveTab('settings')}
            >
              ⚙️ System Settings
            </button>
          </>
        )}
      </div>

      {/* 1. USERS TAB */}
      {activeTab === 'users' && (
        <div className="card">
          <div className="table-controls">
            <input
              type="text"
              placeholder="Search user by name or email…"
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              style={{ minWidth: 220 }}
            />
            <select
              value={userStatusFilter}
              onChange={(e) => setUserStatusFilter(e.target.value)}
            >
              <option value="all">All Statuses</option>
              <option value="pending">Pending Approval</option>
              <option value="active">Active</option>
              <option value="disabled">Disabled</option>
            </select>
            {isAdmin && (
              <select
                value={userTeamFilter}
                onChange={(e) => setUserTeamFilter(e.target.value)}
              >
                <option value="all">All Teams</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>User</th>
                  <th>Email</th>
                  <th>Team / Group</th>
                  <th>Role</th>
                  <th>Storage used</th>
                  {isAdmin && <th>Storage limit</th>}
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.map((u) => {
                  const isSelf = u.id === user.id;
                  const roleOptions = isAdmin
                    ? Array.from(new Set([...ALL_ROLES, ...policies.map((policy) => policy.role)]))
                    : MANAGER_ROLES;

                  return (
                    <tr key={u.id} className={u.status === 'pending' ? 'row-pending' : ''}>
                      <td>
                        <strong>{u.username}</strong>
                        {isSelf && <span className="self-tag">(You)</span>}
                      </td>
                      <td>{u.email}</td>
                      <td>
                        {isAdmin ? (
                          <select
                            value={u.team_id || ''}
                            disabled={isSelf}
                            onChange={(e) =>
                              updateUser(
                                u.id,
                                { team_id: e.target.value ? Number(e.target.value) : null },
                                u.username
                              )
                            }
                          >
                            <option value="">— No Team —</option>
                            {teams.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span>{u.team_name || managerTeamName}</span>
                        )}
                      </td>
                      <td>
                        <select
                          value={u.role}
                          disabled={isSelf}
                          onChange={(e) =>
                            updateUser(u.id, { role: e.target.value }, u.username)
                          }
                        >
                          {roleOptions.map((r) => (
                            <option key={r} value={r}>
                              {r.replace(/_/g, ' ')}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>{formatBytes(u.storage_used_bytes)}</td>
                      {isAdmin && (
                        <td>
                          <div className="row" style={{ alignItems: 'center', flexWrap: 'nowrap' }}>
                            <input
                              key={`${u.id}-${u.storage_limit_bytes ?? 'default'}`}
                              type="number"
                              min="0"
                              step="0.1"
                              defaultValue={u.storage_limit_bytes == null ? '' : String(u.storage_limit_bytes / (1024 ** 3))}
                              placeholder="Default"
                              aria-label={`Storage limit for ${u.username}`}
                              style={{ width: 82 }}
                              onBlur={(e) => {
                                const value = e.target.value.trim();
                                if (!value) {
                                  updateUser(u.id, { storage_limit_bytes: null }, u.username);
                                  return;
                                }
                                const gb = Number(value);
                                const bytes = Math.round(gb * (1024 ** 3));
                                if (!Number.isFinite(gb) || gb < 0 || !Number.isSafeInteger(bytes)) {
                                  toast.error('Enter a valid storage limit in GB');
                                  e.target.value = u.storage_limit_bytes == null ? '' : String(u.storage_limit_bytes / (1024 ** 3));
                                  return;
                                }
                                updateUser(u.id, { storage_limit_bytes: bytes }, u.username);
                              }}
                            />
                            <span>GB</span>
                          </div>
                        </td>
                      )}
                      <td>
                        <select
                          value={u.status}
                          disabled={isSelf}
                          className={`status-select status-${u.status}`}
                          onChange={(e) =>
                            updateUser(u.id, { status: e.target.value }, u.username)
                          }
                        >
                          <option value="pending">pending</option>
                          <option value="active">active</option>
                          <option value="disabled">disabled</option>
                        </select>
                      </td>
                      <td>
                        {u.status === 'pending' && !isSelf && (
                          <button
                            className="btn-approve"
                            onClick={() =>
                              updateUser(u.id, { status: 'active' }, u.username)
                            }
                          >
                            ✓ Approve
                          </button>
                        )}
                        {isAdmin && (
                          <button
                            className="btn-secondary btn-small"
                            onClick={() => openPasswordReset(u)}
                          >
                            Reset password
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!filteredUsers.length && (
                  <tr>
                    <td colSpan={isAdmin ? '8' : '7'} className="center-text">
                      No users match the selected criteria.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 2. ACTIVITY LOGS TAB */}
      {activeTab === 'activity' && (
        <div className="card">
          <div className="table-controls">
            <input
              type="text"
              placeholder="Search by action, user or detail…"
              value={activitySearch}
              onChange={(e) => setActivitySearch(e.target.value)}
              style={{ minWidth: 260 }}
            />
            <select
              value={activityActionFilter}
              onChange={(e) => setActivityActionFilter(e.target.value)}
            >
              <option value="all">All Actions</option>
              {uniqueActions.map((act) => (
                <option key={act} value={act}>
                  {act}
                </option>
              ))}
            </select>
            {isAdmin && (
              <button
                className="btn-danger"
                style={{ marginLeft: 'auto' }}
                onClick={() =>
                  setConfirmModal({
                    title: 'Clear All Activity Logs?',
                    message:
                      'Are you sure you want to permanently delete all activity log records? This cannot be undone.',
                    onConfirm: clearAllActivity,
                  })
                }
              >
                🗑️ Clear All Logs
              </button>
            )}
          </div>

          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>User</th>
                  <th>Role</th>
                  <th>Team</th>
                  <th>Action</th>
                  <th>Detail</th>
                  {isAdmin && <th style={{ width: 80 }}>Manage</th>}
                </tr>
              </thead>
              <tbody>
                {filteredActivities.map((a) => {
                  let badgeClass = 'badge-info';
                  if (a.action.includes('delete') || a.action.includes('clear')) {
                    badgeClass = 'badge-danger';
                  } else if (a.action.includes('upload') || a.action.includes('create') || a.action.includes('signup')) {
                    badgeClass = 'badge-success';
                  } else if (a.action.includes('move')) {
                    badgeClass = 'badge-warning';
                  }

                  return (
                    <tr key={a.id}>
                      <td style={{ whiteSpace: 'nowrap', fontSize: '13px', color: '#555' }}>
                        {new Date(a.created_at).toLocaleString()}
                      </td>
                      <td>
                        <strong>{a.username}</strong>
                      </td>
                      <td>
                        <span className="role-chip">{a.role ? a.role.replace(/_/g, ' ') : '—'}</span>
                      </td>
                      <td>{a.team_name || '—'}</td>
                      <td>
                        <span className={`action-badge ${badgeClass}`}>{a.action}</span>
                      </td>
                      <td className="detail-cell" title={a.detail}>
                        {a.detail || '—'}
                      </td>
                      {isAdmin && (
                        <td>
                          <button
                            className="btn-small-danger"
                            title="Delete this log record"
                            onClick={() => deleteActivity(a.id)}
                          >
                            ×
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
                {!filteredActivities.length && (
                  <tr>
                    <td colSpan={isAdmin ? 7 : 6} className="center-text">
                      No activity logs found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. POLICIES TAB (Admin only) */}
      {isAdmin && activeTab === 'policies' && (
        <div className="card">
          <h3>Roles & Permissions</h3>
          <p className="subtitle">
            Add roles and set their maximum folder and file access. Existing built-in roles are preserved; access grants
            above a role's limit are rejected.
          </p>
          <form className="row role-create-form" onSubmit={addRole}>
            <input
              value={newRoleName}
              onChange={(e) => setNewRoleName(e.target.value)}
              placeholder="New role name (for example, Editor)"
              aria-label="New role name"
              maxLength={40}
              style={{ flex: 1, minWidth: 220 }}
            />
            <button type="submit" disabled={!newRoleName.trim() || roleSaving}>
              {roleSaving ? 'Adding…' : '+ Add role'}
            </button>
          </form>
          <div className="policy-list">
            {policies.map((p) => (
              <div className="policy-row" key={p.role}>
                <div className="policy-info">
                  <strong>{p.role.replace(/_/g, ' ')}</strong>
                  <span className="policy-desc">
                    {p.role === 'senior' && 'Senior engineers / staff'}
                    {p.role === 'junior' && 'Junior staff and associates'}
                    {p.role === 'intern' && 'Interns and temporary workers'}
                    {p.role === 'team_lead' && 'Team leads within their team'}
                    {p.role === 'reporting_manager' && 'Reporting managers within their group'}
                  </span>
                </div>
                <select
                  value={p.max_access}
                  onChange={(e) => setPolicy(p.role, e.target.value)}
                >
                  <option value="read">Read only</option>
                  <option value="read_write">Read & write</option>
                </select>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. TEAMS TAB (Admin only) */}
      {isAdmin && activeTab === 'teams' && (
        <div className="card">
          <h3>Manage Teams & Groups</h3>
          <p className="subtitle">
            Each team has an isolated root folder automatically created on the server disk.
          </p>

          <form className="row team-create-form" onSubmit={addTeam}>
            <input
              placeholder="Enter new team or group name…"
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
              style={{ flex: 1, minWidth: 220 }}
            />
            <button type="submit" disabled={!teamName.trim()}>
              + Create Team
            </button>
          </form>

          <div className="team-grid">
            {teams.map((t) => {
              const memberCount = users.filter((u) => u.team_id === t.id).length;
              return (
                <div key={t.id} className="team-card">
                  <div className="team-card-header">
                    <h4>📁 {t.name}</h4>
                  </div>
                  <p className="team-card-meta">
                    👥 {memberCount} {memberCount === 1 ? 'member' : 'members'}
                  </p>
                  <p className="team-card-meta">
                    Storage used: <strong>{formatBytes(t.storage_used_bytes)}</strong>
                  </p>
                  <div className="team-card-actions">
                    <button
                      type="button"
                      className="btn-secondary btn-small"
                      onClick={() => {
                        setEditingTeam(t);
                        setTeamEditName(t.name);
                      }}
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      className="btn-small-danger"
                      onClick={() => setConfirmModal({
                        title: `Delete "${t.name}"?`,
                        message: 'Only empty teams can be deleted. Teams with members, files, or subfolders must be emptied first.',
                        onConfirm: () => deleteTeam(t),
                      })}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {isAdmin && activeTab === 'settings' && (
        <div className="card">
          <h3>System Settings</h3>
          <p className="subtitle">Control group-wide visibility, cross-team file sharing, and each user's upload storage quota.</p>
          {settings && (
            <div className="policy-list">
              <div className="policy-row">
                <div className="policy-info">
                  <strong>Group-wide folder &amp; file access</strong>
                  <span className="policy-desc">
                    Allow users to view all folders and files inside their assigned team/group. Only Infra and Admins can view every group.
                  </span>
                </div>
                <button
                  className={settings.groupWideAccessEnabled ? 'btn-primary' : 'btn-secondary'}
                  onClick={() => saveSettings({
                    groupWideAccessEnabled: !settings.groupWideAccessEnabled,
                  })}
                  disabled={settingsSaving}
                >
                  {settings.groupWideAccessEnabled ? 'Enabled' : 'Disabled'}
                </button>
              </div>
              <div className="policy-row">
                <div className="policy-info">
                  <strong>Cross-team sharing</strong>
                  <span className="policy-desc">
                    Allow managers to share folders and files with active users in other teams.
                  </span>
                </div>
                <button
                  className={settings.crossTeamSharingEnabled ? 'btn-primary' : 'btn-secondary'}
                  onClick={() => saveSettings({
                    crossTeamSharingEnabled: !settings.crossTeamSharingEnabled,
                  })}
                  disabled={settingsSaving}
                >
                  {settings.crossTeamSharingEnabled ? 'Enabled' : 'Disabled'}
                </button>
              </div>
              <form className="policy-row" onSubmit={saveStorageQuota}>
                <div className="policy-info">
                  <strong>Per-user storage limit</strong>
                  <span className="policy-desc">
                    Total stored file size uploaded by each user. Existing files are retained if the limit is lowered.
                  </span>
                </div>
                <div className="row">
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    aria-label="Per-user storage limit in GB"
                    value={storageQuotaGb}
                    onChange={(e) => setStorageQuotaGb(e.target.value)}
                    disabled={settingsSaving}
                  />
                  <span>GB</span>
                  <button type="submit" disabled={settingsSaving}>
                    Save limit
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {editingTeam && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(e) => {
          if (e.target === e.currentTarget && !teamEditSaving) setEditingTeam(null);
        }}>
          <form className="modal-box" onSubmit={saveTeamName}>
            <div className="modal-header">
              <h3>Rename team</h3>
              <button
                type="button"
                className="btn-close"
                onClick={() => setEditingTeam(null)}
                disabled={teamEditSaving}
                aria-label="Close"
              >
                ×
              </button>
            </div>
            <label style={{ display: 'block', marginTop: 12 }}>
              <span style={{ display: 'block', marginBottom: 6 }}>Team name</span>
              <input
                autoFocus
                maxLength="100"
                value={teamEditName}
                onChange={(e) => setTeamEditName(e.target.value)}
                disabled={teamEditSaving}
                style={{ width: '100%' }}
              />
            </label>
            <div className="modal-actions">
              <button type="button" className="btn-secondary" onClick={() => setEditingTeam(null)} disabled={teamEditSaving}>
                Cancel
              </button>
              <button type="submit" className="btn-primary" disabled={teamEditSaving || !teamEditName.trim()}>
                {teamEditSaving ? 'Saving…' : 'Save name'}
              </button>
            </div>
          </form>
        </div>
      )}

      {passwordResetUser && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !passwordResetSaving) closePasswordReset();
          }}
        >
          <form className="modal-box" onSubmit={resetUserPassword}>
            <div className="modal-header">
              <h3>Reset password</h3>
              <button
                type="button"
                className="btn-close"
                onClick={closePasswordReset}
                disabled={passwordResetSaving}
                aria-label="Close"
              >
                ×
              </button>
            </div>
            <p className="subtitle">Set a new password for {passwordResetUser.username}.</p>
            <label className="password-reset-field">
              <span>New password</span>
              <input
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                disabled={passwordResetSaving}
              />
            </label>
            <label className="password-reset-field">
              <span>Confirm new password</span>
              <input
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={passwordResetSaving}
              />
            </label>
            <div className="modal-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={closePasswordReset}
                disabled={passwordResetSaving}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn-primary"
                disabled={passwordResetSaving || newPassword.length < 8 || !confirmPassword}
              >
                {passwordResetSaving ? 'Resetting…' : 'Set new password'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirmation Modal */}
      {confirmModal && (
        <div className="modal-backdrop">
          <div className="modal-box">
            <h3>{confirmModal.title}</h3>
            <p>{confirmModal.message}</p>
            <div className="modal-actions">
              <button
                className="btn-secondary"
                onClick={() => setConfirmModal(null)}
              >
                Cancel
              </button>
              <button
                className="btn-danger"
                onClick={confirmModal.onConfirm}
                disabled={teamDeleteSaving}
              >
                {teamDeleteSaving ? 'Deleting…' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
