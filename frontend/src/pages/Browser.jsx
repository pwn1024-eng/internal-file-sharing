import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api, { errMsg } from '../api';
import { useAuth } from '../AuthContext';
import { useToast } from '../ToastContext';

const fmtSize = (bytes) => {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const unitIndex = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / (1024 ** unitIndex)).toFixed(1)} ${units[unitIndex]}`;
};

const formatDateTime = (value) => {
  if (!value) return 'Not used yet';
  const date = new Date(`${value.replace(' ', 'T')}Z`);
  return Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleString();
};

const createSpeedMeter = () => {
  let sample = null;
  return (loaded) => {
    const now = performance.now();
    if (!sample) {
      sample = { loaded, time: now, speed: null };
      return null;
    }

    const elapsed = now - sample.time;
    if (elapsed < 500) return sample.speed;

    const speed = Math.max(0, loaded - sample.loaded) / (elapsed / 1000);
    sample = { loaded, time: now, speed };
    return speed;
  };
};

const formatTransferSpeed = (bytesPerSecond) => (
  bytesPerSecond === null
    ? 'Measuring…'
    : `${fmtSize(bytesPerSecond)}/s · ${(bytesPerSecond * 8 / 1_000_000).toFixed(1)} Mbps`
);

const accessLabels = {
  read: 'Read only',
  read_write: 'Read & write',
  none: 'No access',
};

// 1. FOLDER PERMISSIONS (SHARE) MODAL
function FolderPermissionsDialog({ folder, onClose }) {
  const toast = useToast();
  const [perms, setPerms] = useState([]);
  const [members, setMembers] = useState([]);
  const [userId, setUserId] = useState('');
  const [access, setAccess] = useState('read');
  const [loading, setLoading] = useState(false);

  const load = useCallback(() => {
    api.get(`/folders/${folder.id}/permissions`).then((r) => setPerms(r.data));
    api.get('/users/shareable').then((r) => setMembers(r.data));
  }, [folder]);

  useEffect(() => {
    load();
  }, [load]);

  const grant = async () => {
    setLoading(true);
    try {
      await api.post(`/folders/${folder.id}/permissions`, { userId, access });
      toast.success('Folder permission granted');
      load();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setLoading(false);
    }
  };

  const revoke = async (uid, username) => {
    try {
      await api.delete(`/folders/${folder.id}/permissions/${uid}`);
      toast.success(`Revoked folder access for ${username || 'user'}`);
      load();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-box modal-wide">
        <div className="modal-header">
          <h3>👥 Share Folder: “{folder.name}”</h3>
          <button className="btn-close" onClick={onClose}>
            ×
          </button>
        </div>
        <p className="subtitle">
          Grant folder-level access to members. Subfolders and files will inherit this
          permission unless individually restricted.
        </p>

        <div className="row grant-row">
          <select value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">Select member…</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.username} ({m.role.replace(/_/g, ' ')}{m.team_name ? ` · ${m.team_name}` : ''})
              </option>
            ))}
          </select>
          <select value={access} onChange={(e) => setAccess(e.target.value)}>
            <option value="read">Read only</option>
            <option value="read_write">Read & write</option>
          </select>
          <button className="btn-success" onClick={grant} disabled={!userId || loading}>
            {loading ? 'Granting…' : 'Grant Access'}
          </button>
        </div>

        <div className="table-wrapper" style={{ marginTop: 12 }}>
          <table>
            <thead>
              <tr>
                <th>Member</th>
                <th>Role</th>
                <th>Folder Access</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {perms.map((p) => (
                <tr key={p.id}>
                  <td>
                    <strong>{p.username}</strong>
                  </td>
                  <td>
                    <span className="role-chip">{p.role.replace(/_/g, ' ')}</span>
                  </td>
                  <td>
                    <span className={`badge ${p.access === 'read_write' ? 'badge-success' : 'badge-info'}`}>
                      {accessLabels[p.access]}
                    </span>
                  </td>
                  <td>
                    <button
                      className="btn-small-danger"
                      onClick={() => revoke(p.user_id, p.username)}
                    >
                      Revoke
                    </button>
                  </td>
                </tr>
              ))}
              {!perms.length && (
                <tr>
                  <td colSpan="4" className="center-text">
                    No explicit member permissions set on this folder.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="modal-actions" style={{ marginTop: 16 }}>
          <button className="btn-secondary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

// 2. FILE PERMISSIONS (INDIVIDUAL FILE ACCESS) MODAL
function FilePermissionsDialog({ file, folder, onClose }) {
  const toast = useToast();
  const [filePerms, setFilePerms] = useState([]);
  const [members, setMembers] = useState([]);
  const [userId, setUserId] = useState('');
  const [access, setAccess] = useState('read');
  const [loading, setLoading] = useState(false);

  const load = useCallback(() => {
    api.get(`/files/${file.id}/permissions`).then((r) => setFilePerms(r.data));
    api.get('/users/shareable').then((r) => setMembers(r.data));
  }, [file, folder]);

  useEffect(() => {
    load();
  }, [load]);

  const setPermission = async (targetUid, targetAccess) => {
    setLoading(true);
    try {
      await api.post(`/files/${file.id}/permissions`, {
        userId: targetUid || userId,
        access: targetAccess || access,
      });
      toast.success('File access rule updated');
      load();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setLoading(false);
    }
  };

  const resetToInherit = async (uid, username) => {
    try {
      await api.delete(`/files/${file.id}/permissions/${uid}`);
      toast.success(`Reset ${username || 'user'} to folder default`);
      load();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-box modal-wide">
        <div className="modal-header">
          <h3>🔒 File Permissions: “{file.original_name}”</h3>
          <button className="btn-close" onClick={onClose}>
            ×
          </button>
        </div>
        <p className="subtitle">
          Control access to this specific file. You can restrict sensitive files so that certain
          seniors, juniors, or interns cannot view or download them, or grant explicit permissions.
        </p>

        <div className="row grant-row">
          <select value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">Select member…</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.username} ({m.role.replace(/_/g, ' ')}{m.team_name ? ` · ${m.team_name}` : ''})
              </option>
            ))}
          </select>
          <select value={access} onChange={(e) => setAccess(e.target.value)}>
            <option value="read">Read only</option>
            <option value="read_write">Read & write</option>
            <option value="none">Restricted (No access - Hidden)</option>
          </select>
          <button
            className={access === 'none' ? 'btn-warning' : 'btn-success'}
            onClick={() => setPermission(userId, access)}
            disabled={!userId || loading}
          >
            {loading ? 'Saving…' : 'Set File Access'}
          </button>
        </div>

        <div className="table-wrapper" style={{ marginTop: 12 }}>
          <table>
            <thead>
              <tr>
                <th>Member</th>
                <th>Role</th>
                <th>File Rule</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filePerms.map((p) => {
                let badgeStyle = 'badge-info';
                let labelText = 'Read only';
                if (p.access === 'none') {
                  badgeStyle = 'badge-danger';
                  labelText = 'Restricted (Hidden)';
                } else if (p.access === 'read_write') {
                  badgeStyle = 'badge-success';
                  labelText = 'Read & write';
                }

                return (
                  <tr key={p.id}>
                    <td>
                      <strong>{p.username}</strong>
                    </td>
                    <td>
                      <span className="role-chip">{p.role.replace(/_/g, ' ')}</span>
                    </td>
                    <td>
                      <span className={`badge ${badgeStyle}`}>{labelText}</span>
                    </td>
                    <td>
                      <button
                        className="btn-warning btn-small"
                        onClick={() => resetToInherit(p.user_id, p.username)}
                        title="Remove override and inherit folder permission"
                      >
                        Reset to Inherited
                      </button>
                    </td>
                  </tr>
                );
              })}
              {!filePerms.length && (
                <tr>
                  <td colSpan="4" className="center-text">
                    All team members currently inherit the default folder access for this file.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="modal-actions" style={{ marginTop: 16 }}>
          <button className="btn-secondary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

// 3. BULK FILE PERMISSIONS DIALOG
function BulkFilePermissionsDialog({ files, onClose }) {
  const toast = useToast();
  const [members, setMembers] = useState([]);
  const [userId, setUserId] = useState('');
  const [access, setAccess] = useState('read');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api.get('/users/shareable').then((r) => setMembers(r.data)).catch((e) => toast.error(errMsg(e)));
  }, [toast]);

  const applyPermission = async () => {
    if (!userId || loading) return;
    setLoading(true);
    const failures = [];
    for (const file of files) {
      try {
        await api.post(`/files/${file.id}/permissions`, { userId: Number(userId), access });
      } catch (e) {
        failures.push({ name: file.name, error: errMsg(e) });
      }
    }
    setLoading(false);
    if (failures.length) {
      toast.error(`Updated ${files.length - failures.length} files; ${failures[0].name}: ${failures[0].error}`);
    } else {
      toast.success(`Permission applied to ${files.length} selected ${files.length === 1 ? 'file' : 'files'}`);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-box modal-wide">
        <div className="modal-header">
          <h3>🔒 File Permissions: {files.length} selected files</h3>
          <button className="btn-close" onClick={onClose}>×</button>
        </div>
        <p className="subtitle">Set the same access rule on every selected file.</p>
        <div className="row grant-row">
          <select value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">Select member…</option>
            {members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.username} ({member.role.replace(/_/g, ' ')}{member.team_name ? ` · ${member.team_name}` : ''})
              </option>
            ))}
          </select>
          <select value={access} onChange={(e) => setAccess(e.target.value)}>
            <option value="read">Read only</option>
            <option value="read_write">Read & write</option>
            <option value="none">Restricted (No access - Hidden)</option>
          </select>
          <button
            className={access === 'none' ? 'btn-warning' : 'btn-success'}
            onClick={applyPermission}
            disabled={!userId || loading}
          >
            {loading ? 'Saving…' : 'Apply to Selected Files'}
          </button>
        </div>
      </div>
    </div>
  );
}

// 3. MOVE MODAL
function MoveModal({ items, onClose, onMoved }) {
  const { error: showError, success: showSuccess } = useToast();
  const [targets, setTargets] = useState([]);
  const [targetFolderId, setTargetFolderId] = useState('');
  const [browseFolderId, setBrowseFolderId] = useState(null);
  const [targetsLoading, setTargetsLoading] = useState(true);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setTargetsLoading(true);
    api.get('/folders/movable-targets').then((r) => {
      const byId = new Map(r.data.map((folder) => [folder.id, folder]));
      const selectedFolderIds = new Set(
        items.filter((item) => item.type === 'folder').map((item) => item.id)
      );
      const sourceFolderIds = new Set(
        items.map((item) => item.sourceFolderId).filter((id) => id != null)
      );
      const valid = r.data.filter((target) => {
        if (sourceFolderIds.has(target.id)) return false;
        let current = target;
        while (current) {
          if (selectedFolderIds.has(current.id)) return false;
          current = byId.get(current.parent_id);
        }
        return true;
      });
      setTargets(valid);
      setBrowseFolderId(null);
      setTargetFolderId('');
      setTargetsLoading(false);
    }).catch((e) => {
      showError(errMsg(e));
      setTargetsLoading(false);
    });
  }, [items, showError]);

  const targetsById = new Map(targets.map((folder) => [folder.id, folder]));
  const currentBrowseFolder = targetsById.get(browseFolderId);
  const visibleTargets = targets.filter((folder) => (
    browseFolderId
      ? folder.parent_id === browseFolderId
      : !targetsById.has(folder.parent_id)
  ));
  const rootTargets = targets.filter((folder) => !targetsById.has(folder.parent_id));
  const browsePath = [];
  let pathFolder = currentBrowseFolder;
  while (pathFolder) {
    browsePath.unshift(pathFolder);
    pathFolder = targetsById.get(pathFolder.parent_id);
  }
  const activeRootId = browsePath[0]?.id ?? null;
  const targetFolderObj = targets.find((t) => String(t.id) === String(targetFolderId));

  const openFolder = (folderId) => {
    setBrowseFolderId(folderId);
    if (folderId == null) {
      setTargetFolderId('');
      return;
    }
    const folder = targetsById.get(folderId);
    if (folder?.canMoveInto) setTargetFolderId(String(folderId));
  };

  const handleBack = () => {
    if (!browseFolderId) {
      onClose();
      return;
    }
    openFolder(
      currentBrowseFolder && targetsById.has(currentBrowseFolder.parent_id)
        ? currentBrowseFolder.parent_id
        : null
    );
  };

  const handleMove = async () => {
    if (!targetFolderId) return;
    setLoading(true);
    const failures = [];
    for (const item of items) {
      try {
        await api.post(`/${item.type === 'file' ? 'files' : 'folders'}/${item.id}/move`, {
          targetFolderId: Number(targetFolderId),
        });
      } catch (e) {
        failures.push({ name: item.name, error: errMsg(e) });
      }
    }
    setLoading(false);
    const movedCount = items.length - failures.length;
    if (movedCount > 0) onMoved();
    if (failures.length) {
      showError(
        `${movedCount} moved, ${failures.length} failed. ${failures[0].name}: ${failures[0].error}`
      );
      if (!movedCount) return;
    } else {
      showSuccess(`Moved ${items.length} ${items.length === 1 ? 'item' : 'items'} to ${targetFolderObj?.name || 'folder'}`);
    }
    onClose();
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-box modal-wide move-dialog">
        <header className="move-dialog-header">
          <div className="move-dialog-controls">
            <button type="button" className="move-back-button" onClick={handleBack} disabled={loading}>
              <span aria-hidden="true">‹</span> Back
            </button>
            <div className="move-dialog-title">
              <span className="move-dialog-icon" aria-hidden="true">📦</span>
              <div>
                <h3>Move {items.length === 1 ? 'Item' : `${items.length} Items`}</h3>
                <p>
                  {items.length === 1
                    ? <>Moving <strong>“{items[0].name}”</strong></>
                    : `Moving ${items.length} selected files and folders`}
                </p>
              </div>
            </div>
          </div>
          <div className="move-dialog-header-actions">
            <button
              className="btn-primary move-confirm-button"
              onClick={handleMove}
              disabled={!targetFolderId || targetsLoading || loading || !targets.length}
            >
              {loading ? 'Moving…' : 'Confirm Move'}
            </button>
            <button className="move-window-close" onClick={onClose} disabled={loading} aria-label="Close move dialog">
              ×
            </button>
          </div>
        </header>

        <div className="move-browser">
          <aside className="move-sidebar" aria-label="Accessible folders">
            <div className="move-sidebar-label">FOLDERS</div>
            <button
              type="button"
              className={`move-sidebar-item${browseFolderId === null ? ' is-active' : ''}`}
              onClick={() => openFolder(null)}
              disabled={loading}
            >
              <span aria-hidden="true">🗂️</span>
              <span>All folders</span>
            </button>
            {rootTargets.map((folder) => (
              <button
                key={folder.id}
                type="button"
                className={`move-sidebar-item${String(activeRootId) === String(folder.id) ? ' is-active' : ''}`}
                onClick={() => openFolder(folder.id)}
                disabled={loading}
                title={folder.name}
              >
                <span aria-hidden="true">📁</span>
                <span>{folder.name}</span>
              </button>
            ))}
          </aside>

          <section className="move-folder-pane" aria-label="Choose a destination folder">
            <div className="move-pane-heading">
              <div className="crumbs">
                <span className="move-path-label">Path</span>
                <button type="button" className="move-breadcrumb" onClick={() => openFolder(null)}>
                  Accessible folders
                </button>
                {browsePath.map((folder) => (
                  <span key={folder.id} className="crumb-segment">
                    <span aria-hidden="true">/</span>
                    <button
                      type="button"
                      className="move-breadcrumb"
                      onClick={() => openFolder(folder.id)}
                    >
                      {folder.name}
                    </button>
                  </span>
                ))}
              </div>
              <span className="move-folder-count">
                {visibleTargets.length} {visibleTargets.length === 1 ? 'folder' : 'folders'}
              </span>
            </div>

            <div className="move-folder-table">
              <div className="move-folder-table-head">
                <span>Name</span>
                <span>Access</span>
                <span aria-hidden="true" />
              </div>
              {visibleTargets.map((folder) => (
                <div
                  key={folder.id}
                  className={`move-folder-row${String(folder.id) === targetFolderId ? ' is-selected' : ''}`}
                  onDoubleClick={() => !loading && openFolder(folder.id)}
                  title={`Double-click to open ${folder.name}`}
                >
                  <button
                    type="button"
                    className="move-folder-name"
                    onClick={() => {
                      if (!folder.canMoveInto) return;
                      setTargetFolderId((current) => (
                        String(folder.id) === current ? '' : String(folder.id)
                      ));
                    }}
                    disabled={loading}
                    aria-disabled={!folder.canMoveInto}
                    aria-pressed={String(folder.id) === targetFolderId}
                    title={folder.canMoveInto
                      ? String(folder.id) === targetFolderId
                        ? `Clear ${folder.name} as destination`
                        : `Choose ${folder.name} as destination`
                      : 'You have read-only access'}
                  >
                    <span className={`move-selection-mark${String(folder.id) === targetFolderId ? ' is-selected' : ''}`} aria-hidden="true">
                      {String(folder.id) === targetFolderId ? '✓' : ''}
                    </span>
                    <span aria-hidden="true">📁</span>
                    <span>{folder.name}</span>
                  </button>
                  <span className={`move-access${folder.canMoveInto ? ' can-move' : ''}`}>
                    {folder.canMoveInto ? 'Can move' : 'Read only'}
                  </span>
                </div>
              ))}
              {!visibleTargets.length && !targetsLoading && (
                <p className="move-empty-state">No accessible subfolders here.</p>
              )}
              {targetsLoading && (
                <p className="move-empty-state">Loading destination folders…</p>
              )}
            </div>

            {!targets.length && !targetsLoading && (
              <p className="move-empty-state">No valid destination folders are available.</p>
            )}
            {targets.length > 0 && !targets.some((folder) => folder.canMoveInto) && (
              <p className="move-permission-note">
                These folders are accessible to browse, but none allow moving items into them.
              </p>
            )}
          </section>
        </div>

        <footer className="move-dialog-footer">
          <div className="move-destination-summary">
            <span className="move-destination-label">Destination</span>
            <strong>{targetFolderObj?.name || 'Choose a folder above'}</strong>
          </div>
          <button className="btn-secondary" onClick={onClose} disabled={loading}>
            Cancel
          </button>
        </footer>
      </div>
    </div>
  );
}

// 4. MAIN BROWSER COMPONENT
export default function Browser() {
  const { user } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const folderParam = searchParams.get('folder');
  const parsedParent = folderParam ? Number(folderParam) : null;
  const parent = Number.isInteger(parsedParent) && parsedParent > 0 ? parsedParent : null;
  const [data, setData] = useState({ folders: [], files: [], breadcrumbs: [] });
  const [storageUsage, setStorageUsage] = useState(null);
  const [duplicateModal, setDuplicateModal] = useState(null);
  const [duplicateApplyAll, setDuplicateApplyAll] = useState(false);
  const [error, setError] = useState('');
  const [sharingFolder, setSharingFolder] = useState(null);
  const [permFile, setPermFile] = useState(null);
  const [permFiles, setPermFiles] = useState(null);
  const [moveItems, setMoveItems] = useState(null);
  const [renameItem, setRenameItem] = useState(null);
  const [renameName, setRenameName] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(null);
  const [newFolderModal, setNewFolderModal] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [detailsItem, setDetailsItem] = useState(null);
  const [contextMenu, setContextMenu] = useState(null);
  const [selectedItems, setSelectedItems] = useState([]);
  const [deleting, setDeleting] = useState(false);
  const [bulkDownloading, setBulkDownloading] = useState(false);
  const [compressing, setCompressing] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null); // { percent, loaded, total, count }
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const fileInput = useRef();
  const folderInput = useRef();
  const selectAllRef = useRef();

  const setParent = useCallback((folderId) => {
    const nextParams = new URLSearchParams(searchParams);
    if (folderId) nextParams.set('folder', String(folderId));
    else nextParams.delete('folder');
    setSearchParams(nextParams);
  }, [searchParams, setSearchParams]);

  const load = useCallback(async () => {
    try {
      const { data: res } = await api.get('/folders', { params: parent ? { parent } : {} });
      setData(res);
      setError('');
    } catch (e) {
      setError(errMsg(e));
      toast.error(errMsg(e));
    }
  }, [parent, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const loadStorageUsage = async () => {
    try {
      const { data: usage } = await api.get('/users/me/storage');
      setStorageUsage(usage);
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  useEffect(() => {
    loadStorageUsage();
    const handleStorageUpdated = () => loadStorageUsage();
    window.addEventListener('storage-updated', handleStorageUpdated);
    return () => window.removeEventListener('storage-updated', handleStorageUpdated);
  }, []);

  const canWrite = data.access === 'read_write';
  const canCreateFolders = data.canCreateFolders === true;
  const storagePercent = storageUsage?.limitBytes
    ? Math.min((storageUsage.usedBytes / storageUsage.limitBytes) * 100, 100)
    : storageUsage?.usedBytes ? 100 : 0;
  const storageLevel = storagePercent >= 90 ? 'danger' : storagePercent >= 75 ? 'warning' : 'safe';
  const normalizedSearch = searchTerm.trim().toLowerCase();
  const visibleFolders = data.folders.filter((folder) =>
    folder.name.toLowerCase().includes(normalizedSearch)
  );
  const visibleFiles = data.files.filter((file) =>
    file.original_name.toLowerCase().includes(normalizedSearch) ||
    (file.uploaded_by || '').toLowerCase().includes(normalizedSearch)
  );
  const selectableItems = [
    ...visibleFolders
      .filter((folder) => ['read', 'read_write'].includes(folder.access))
      .map((folder) => ({
        key: `folder:${folder.id}`,
        id: folder.id,
        type: 'folder',
        name: folder.name,
        sourceFolderId: folder.parent_id,
        team_id: folder.team_id,
        access: folder.access,
        canWrite: folder.access === 'read_write' && !!folder.parent_id,
      })),
    ...visibleFiles
      .filter((file) => ['read', 'read_write'].includes(file.access))
      .map((file) => ({
        key: `file:${file.id}`,
        id: file.id,
        type: 'file',
        name: file.original_name,
        original_name: file.original_name,
        size: file.size,
        sourceFolderId: file.folder_id,
        folder_id: file.folder_id,
        team_id: file.team_id || data.current?.team_id,
        access: file.access,
        canWrite: file.access === 'read_write',
      })),
  ];
  const selectedFileCount = selectedItems.filter((item) => item.type === 'file').length;
  const selectedCanWrite = selectedItems.every((item) => item.canWrite !== false);
  const singleSelectedItem = selectedItems.length === 1 ? selectedItems[0] : null;
  const selectedFile = singleSelectedItem?.type === 'file'
    ? data.files.find((file) => file.id === singleSelectedItem.id)
    : null;
  const canRenameSelected = singleSelectedItem?.type === 'file'
    ? singleSelectedItem.canWrite
    : singleSelectedItem?.type === 'folder' && user?.role === 'super_admin' && !!singleSelectedItem.sourceFolderId;
  const canExtractSelected = selectedFile &&
    selectedFile.original_name.toLowerCase().endsWith('.zip') &&
    selectedFile.access === 'read_write' &&
    canWrite;
  const selectedKeys = new Set(selectedItems.map((item) => item.key));
  const selectedVisibleCount = selectableItems.filter((item) => selectedKeys.has(item.key)).length;
  const canManageSelectedPermissions = ['admin', 'super_admin', 'reporting_manager', 'team_lead'].includes(user?.role) &&
    selectedItems.every((item) => ['admin', 'super_admin'].includes(user.role) || item.team_id === user.team_id);

  useEffect(() => {
    setSelectedItems([]);
    setContextMenu(null);
  }, [parent, normalizedSearch]);

  useEffect(() => {
    if (!contextMenu) return undefined;
    const closeContextMenu = () => setContextMenu(null);
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') closeContextMenu();
    };
    document.addEventListener('click', closeContextMenu);
    document.addEventListener('scroll', closeContextMenu, true);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('click', closeContextMenu);
      document.removeEventListener('scroll', closeContextMenu, true);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate =
        selectedVisibleCount > 0 && selectedVisibleCount < selectableItems.length;
    }
  }, [selectedVisibleCount, selectableItems.length]);

  const toggleSelection = (item, checked) => {
    setSelectedItems((current) => {
      if (checked) return current.some((selected) => selected.key === item.key) ? current : [...current, item];
      return current.filter((selected) => selected.key !== item.key);
    });
  };

  const toggleAllVisible = (checked) => {
    const visibleKeys = new Set(selectableItems.map((item) => item.key));
    setSelectedItems((current) => {
      const otherSelections = current.filter((item) => !visibleKeys.has(item.key));
      return checked ? [...otherSelections, ...selectableItems] : otherSelections;
    });
  };

  const openSelectedPermissions = () => {
    if (selectedItems.length === 1) {
      const selected = selectedItems[0];
      if (selected.type === 'folder') {
        setSharingFolder(selected);
      } else {
        setPermFile({
          id: selected.id,
          original_name: selected.name,
          folder_id: selected.folder_id,
          team_id: selected.team_id,
        });
      }
      return;
    }

    setPermFiles(selectedItems);
  };

  const openNewFolderModal = () => {
    setNewFolderName('');
    setNewFolderModal(true);
  };

  const createFolder = async (e) => {
    e.preventDefault();
    const name = newFolderName.trim();
    if (!name) return;

    setCreatingFolder(true);
    try {
      await api.post('/folders', { name, parentId: parent });
      toast.success(`Folder "${name}" created`);
      setNewFolderModal(false);
      load();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setCreatingFolder(false);
    }
  };

  const uploadLargeFileChunked = async (file, folderId, conflictAction, onBytesProgress) => {
    const relativePath = file.webkitRelativePath || file.name;
    const { data: initData } = await api.post('/files/upload/chunk/init', {
      folderId,
      relativePath,
      size: file.size,
      mime: file.type || 'application/octet-stream',
      conflictAction,
    });

    const { uploadId, chunkSize, totalChunks } = initData;
    const chunkLoaded = new Array(totalChunks).fill(0);
    let nextIndex = 0;

    const report = () => {
      const sum = chunkLoaded.reduce((acc, v) => acc + v, 0);
      onBytesProgress(sum);
    };

    const worker = async () => {
      while (true) {
        const index = nextIndex;
        nextIndex += 1;
        if (index >= totalChunks) break;

        const start = index * chunkSize;
        const end = Math.min(file.size, start + chunkSize);
        const slice = file.slice(start, end);

        await api.post(`/files/upload/chunk/${uploadId}/${index}`, slice, {
          headers: { 'Content-Type': 'application/octet-stream' },
          onUploadProgress: (pe) => {
            chunkLoaded[index] = Math.min(slice.size, pe.loaded || 0);
            report();
          },
        });
        chunkLoaded[index] = slice.size;
        report();
      }
    };

    const concurrency = Math.min(6, totalChunks);
    try {
      await Promise.all(Array.from({ length: concurrency }, () => worker()));
      await api.post(`/files/upload/chunk/${uploadId}/complete`);
    } catch (err) {
      api.delete(`/files/upload/chunk/${uploadId}`).catch(() => {});
      throw err;
    }
  };

  const performUpload = async (files, folderId, conflictDecisions = {}) => {
    const filesToUpload = files.filter((f) => conflictDecisions[f.webkitRelativePath || f.name] !== 'skip');
    if (!filesToUpload.length) {
      toast.info('Upload skipped — no files uploaded');
      return;
    }

    const CHUNK_THRESHOLD_BYTES = 16 * 1024 * 1024;
    const largeFiles = filesToUpload.filter((f) => f.size >= CHUNK_THRESHOLD_BYTES);
    const smallFiles = filesToUpload.filter((f) => f.size < CHUNK_THRESHOLD_BYTES);
    const totalBytesAll = Math.max(1, filesToUpload.reduce((sum, f) => sum + f.size, 0));

    const measureUploadSpeed = createSpeedMeter();
    setUploadProgress({ percent: 0, loaded: 0, total: totalBytesAll, count: filesToUpload.length, speed: null });

    let completedBytes = 0;
    const updateOverallProgress = (currentInFlightBytes) => {
      const loaded = Math.min(totalBytesAll, completedBytes + currentInFlightBytes);
      const percent = Math.round((loaded * 100) / totalBytesAll);
      const speed = measureUploadSpeed(loaded);
      setUploadProgress({
        percent,
        loaded,
        total: totalBytesAll,
        count: filesToUpload.length,
        speed,
      });
    };

    try {
      if (smallFiles.length > 0) {
        const smallTotalBytes = smallFiles.reduce((sum, f) => sum + f.size, 0);
        const fd = new FormData();
        smallFiles.forEach((f) => fd.append('paths', f.webkitRelativePath || f.name));
        smallFiles.forEach((f) => fd.append('files', f));
        if (Object.keys(conflictDecisions).length > 0) {
          fd.append('conflicts', JSON.stringify(conflictDecisions));
        }
        await api.post('/files/upload', fd, {
          params: { folderId },
          onUploadProgress: (pe) => {
            if (pe.total) {
              const ratio = Math.min(1, pe.loaded / pe.total);
              updateOverallProgress(Math.round(ratio * smallTotalBytes));
            }
          },
        });
        completedBytes += smallTotalBytes;
        updateOverallProgress(0);
      }

      for (const file of largeFiles) {
        const relativePath = file.webkitRelativePath || file.name;
        const conflictAction = conflictDecisions[relativePath] || 'keep';
        await uploadLargeFileChunked(file, folderId, conflictAction, (loadedForFile) => {
          updateOverallProgress(loadedForFile);
        });
        completedBytes += file.size;
        updateOverallProgress(0);
      }

      const skippedCount = files.length - filesToUpload.length;
      const suffix = skippedCount > 0 ? ` (${skippedCount} skipped)` : '';
      toast.success(`Successfully uploaded ${filesToUpload.length} ${filesToUpload.length === 1 ? 'file' : 'files'}${suffix}`);
      load();
      loadStorageUsage();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setTimeout(() => setUploadProgress(null), 800);
    }
  };

  const uploadFiles = async (selectedFiles, folderId = parent) => {
    const files = Array.from(selectedFiles || []);
    if (!files.length) return;

    try {
      const { data: checkData } = await api.post('/files/upload/check', {
        folderId,
        paths: files.map((f) => f.webkitRelativePath || f.name),
      });
      const conflicts = checkData?.conflicts || [];
      if (conflicts.length > 0) {
        setDuplicateApplyAll(false);
        setDuplicateModal({
          files,
          folderId,
          conflicts,
          index: 0,
          decisions: {},
        });
        return;
      }
    } catch (err) {
      toast.error(errMsg(err));
      return;
    }

    await performUpload(files, folderId, {});
  };

  const resolveDuplicate = async (choice) => {
    if (!duplicateModal) return;
    const { files, folderId, conflicts, index, decisions } = duplicateModal;
    const nextDecisions = { ...decisions };

    if (duplicateApplyAll) {
      for (let i = index; i < conflicts.length; i += 1) {
        nextDecisions[conflicts[i].path] = choice;
      }
      setDuplicateModal(null);
      setDuplicateApplyAll(false);
      await performUpload(files, folderId, nextDecisions);
      return;
    }

    nextDecisions[conflicts[index].path] = choice;
    if (index + 1 < conflicts.length) {
      setDuplicateModal({
        ...duplicateModal,
        index: index + 1,
        decisions: nextDecisions,
      });
    } else {
      setDuplicateModal(null);
      setDuplicateApplyAll(false);
      await performUpload(files, folderId, nextDecisions);
    }
  };

  const upload = (e) => {
    uploadFiles(e.target.files);
    e.target.value = '';
  };

  const downloadBlob = (blob, name) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const readDownloadError = async (error) => {
    const responseData = error.response?.data;
    if (responseData instanceof Blob) {
      try {
        const body = JSON.parse(await responseData.text());
        return body.error || errMsg(error);
      } catch {
        return errMsg(error);
      }
    }
    return responseData?.error || error.message || errMsg(error);
  };

  const hasDraggedFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFiles(false);
    if (hasDraggedFiles(e) && canWrite) uploadFiles(e.dataTransfer.files);
  };

  const handleFolderDragOver = (e, folder) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = folder.access === 'read_write' ? 'copy' : 'none';
  };

  const handleFolderDrop = (e, folder) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFiles(false);
    if (folder.access !== 'read_write') {
      toast.error('Read & write access is required to upload to this folder');
      return;
    }
    uploadFiles(e.dataTransfer.files, folder.id);
  };

  const download = async (file, notify = true) => {
    const knownSize = Number(file.size) || 0;
    const measureDownloadSpeed = createSpeedMeter();
    setDownloadProgress({
      fileId: file.id,
      name: file.original_name,
      loaded: 0,
      total: knownSize,
      percent: knownSize ? 0 : null,
      speed: null,
    });
    try {
      if (notify) toast.info(`Preparing download: ${file.original_name}…`);
      const res = await api.get(`/files/${file.id}/download`, {
        responseType: 'blob',
        onDownloadProgress: (event) => {
          const total = event.total || knownSize;
          const speed = measureDownloadSpeed(event.loaded);
          setDownloadProgress({
            fileId: file.id,
            name: file.original_name,
            loaded: event.loaded,
            total,
            percent: total ? Math.min(100, Math.round((event.loaded * 100) / total)) : null,
            speed,
          });
        },
      });
      const downloadedSize = res.data.size || knownSize;
      setDownloadProgress({
        fileId: file.id,
        name: file.original_name,
        loaded: downloadedSize,
        total: downloadedSize,
        percent: 100,
        speed: measureDownloadSpeed(downloadedSize),
      });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.original_name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (notify) toast.success(`Downloaded: ${file.original_name}`);
      load();
      return null;
    } catch (err) {
      if (err.name === 'AbortError') return null;
      const message = err.response?.data?.error || err.message || errMsg(err);
      if (notify) toast.error(message);
      return message;
    } finally {
      setTimeout(() => {
        setDownloadProgress((current) => current?.fileId === file.id ? null : current);
      }, 800);
    }
  };

  const downloadSelected = async () => {
    const files = selectedItems.filter((item) => item.type === 'file');
    if (!files.length || bulkDownloading) return;

    setBulkDownloading(true);
    if (files.length === 1) {
      const errorMessage = await download(files[0], false);
      setBulkDownloading(false);
      if (errorMessage) toast.error(errorMessage);
      else toast.success(`Downloaded: ${files[0].name}`);
      return;
    }

    const measureDownloadSpeed = createSpeedMeter();
    setDownloadProgress({
      fileId: 'zip-download',
      name: `${files.length} selected files`,
      loaded: 0,
      total: 0,
      percent: null,
      speed: null,
    });
    try {
      const response = await api.post('/files/download-zip', {
        fileIds: files.map((file) => file.id),
      }, {
        responseType: 'blob',
        onDownloadProgress: (event) => {
          const total = event.total || 0;
          setDownloadProgress({
            fileId: 'zip-download',
            name: `${files.length} selected files`,
            loaded: event.loaded,
            total,
            percent: total ? Math.min(100, Math.round((event.loaded * 100) / total)) : null,
            speed: measureDownloadSpeed(event.loaded),
          });
        },
      });
      downloadBlob(response.data, 'files.zip');
      toast.success(`Downloaded ${files.length} selected files as a ZIP`);
      load();
    } catch (error) {
      toast.error(await readDownloadError(error));
    } finally {
      setBulkDownloading(false);
      setDownloadProgress((current) => current?.fileId === 'zip-download' ? null : current);
    }
  };

  const compressSelected = async (itemsToCompress = selectedItems) => {
    if (!itemsToCompress.length || compressing) return;
    setCompressing(true);
    try {
      const { data: result } = await api.post('/files/compress', {
        items: itemsToCompress.map(({ type, id }) => ({ type, id })),
        folderId: parent,
      });
      toast.success(`Created ${result.file.original_name}`);
      setSelectedItems([]);
      load();
      loadStorageUsage();
    } catch (error) {
      toast.error(errMsg(error));
    } finally {
      setCompressing(false);
    }
  };

  const extractArchive = async (file) => {
    try {
      const { data: result } = await api.post(`/files/${file.id}/extract`);
      toast.success(`Extracted ${file.original_name} to ${result.folder.name}`);
      load();
      loadStorageUsage();
    } catch (error) {
      toast.error(errMsg(error));
    }
  };

  const executeDelete = async () => {
    if (!deleteConfirm) return;
    setDeleting(true);
    const failures = [];
    for (const item of deleteConfirm.items) {
      try {
        await api.delete(`/${item.type === 'file' ? 'files' : 'folders'}/${item.id}`);
      } catch (e) {
        failures.push({ ...item, error: errMsg(e) });
      }
    }
    setDeleting(false);
    setDeleteConfirm(null);
    setSelectedItems(failures);
    if (deleteConfirm.items.length > failures.length) {
      load();
      loadStorageUsage();
    }

    if (failures.length) {
      const deletedCount = deleteConfirm.items.length - failures.length;
      toast.error(
        `${deletedCount} deleted, ${failures.length} failed. ${failures[0].name}: ${failures[0].error}`
      );
    } else {
      toast.success(`Deleted ${deleteConfirm.items.length} selected ${deleteConfirm.items.length === 1 ? 'item' : 'items'}`);
    }
  };

  const openRename = (item) => {
    setRenameItem(item);
    setRenameName(item.name);
  };

  const rename = async (e) => {
    e.preventDefault();
    const name = renameName.trim();
    if (!renameItem || !name) return;
    setRenaming(true);
    try {
      await api.post(`/${renameItem.type === 'file' ? 'files' : 'folders'}/${renameItem.id}/rename`, { name });
      toast.success(`${renameItem.type === 'file' ? 'File' : 'Folder'} renamed`);
      setRenameItem(null);
      setSelectedItems([]);
      load();
    } catch (error) {
      toast.error(errMsg(error));
    } finally {
      setRenaming(false);
    }
  };

  const openContextMenu = (event, item) => {
    event.preventDefault();
    event.stopPropagation();
    const menuWidth = 220;
    const menuHeight = 340;
    setContextMenu({
      item,
      x: Math.min(event.clientX, window.innerWidth - menuWidth - 8),
      y: Math.min(event.clientY, window.innerHeight - menuHeight - 8),
    });
  };

  const runContextAction = (action) => {
    const item = contextMenu?.item;
    if (!item) return;
    setContextMenu(null);

    if (action === 'open' && item.type === 'folder') {
      setParent(item.id);
    } else if (action === 'download' && item.type === 'file') {
      download(item);
    } else if (action === 'details') {
      setDetailsItem(item);
    } else if (action === 'rename') {
      openRename(item);
    } else if (action === 'extract') {
      extractArchive(item);
    } else if (action === 'permissions') {
      setSelectedItems([item]);
      if (item.type === 'folder') setSharingFolder(item);
      else setPermFile(item);
    } else if (action === 'compress') {
      compressSelected([item]);
    } else if (action === 'move') {
      setMoveItems([item]);
    } else if (action === 'delete') {
      setDeleteConfirm({ items: [item] });
    }
  };

  const contextItem = contextMenu?.item;
  const contextCanRename = contextItem?.type === 'file'
    ? contextItem.canWrite
    : contextItem?.type === 'folder' && user?.role === 'super_admin' && !!contextItem.sourceFolderId;
  const contextCanExtract = contextItem?.type === 'file'
    && contextItem.original_name?.toLowerCase().endsWith('.zip')
    && contextItem.access === 'read_write'
    && canWrite;
  const contextCanManagePermissions = contextItem &&
    ['admin', 'super_admin', 'reporting_manager', 'team_lead'].includes(user?.role) &&
    (['admin', 'super_admin'].includes(user.role) || contextItem.team_id === user.team_id);
  const contextCanWrite = contextItem?.canWrite === true;
  const contextCanCompress = contextCanWrite && canWrite;

  const deleteItems = deleteConfirm?.items || [];
  const deleteFileCount = deleteItems.filter((item) => item.type === 'file').length;
  const deleteFolderCount = deleteItems.filter((item) => item.type === 'folder').length;
  const deleteSummary = [
    deleteFileCount ? `${deleteFileCount} file${deleteFileCount === 1 ? '' : 's'}` : '',
    deleteFolderCount ? `${deleteFolderCount} folder${deleteFolderCount === 1 ? '' : 's'}` : '',
  ].filter(Boolean).join(' and ');
  const detailRows = detailsItem ? [
    ['Type', detailsItem.type === 'folder' ? 'Folder' : 'File'],
    ['Size', detailsItem.type === 'file' ? fmtSize(detailsItem.size) : '—'],
    ['Content type', detailsItem.type === 'file' ? detailsItem.mime || 'Unknown' : '—'],
    ['Owner', detailsItem.type === 'file' ? detailsItem.uploaded_by || '—' : '—'],
    ['Access', accessLabels[detailsItem.access] || detailsItem.access || '—'],
    ['Location', detailsItem.type === 'folder'
      ? detailsItem.disk_path || '—'
      : detailsItem.folder_name || data.current?.name || '—'],
    ['Created', detailsItem.created_at ? new Date(`${detailsItem.created_at.replace(' ', 'T')}Z`).toLocaleString() : '—'],
  ] : [];

  return (
    <div
      className="browser-page"
      onDragEnter={(e) => {
        if (canWrite && hasDraggedFiles(e)) {
          e.preventDefault();
          setIsDraggingFiles(true);
        }
      }}
      onDragLeave={(e) => {
        if (hasDraggedFiles(e) && !e.currentTarget.contains(e.relatedTarget)) {
          setIsDraggingFiles(false);
        }
      }}
      onDragOver={(e) => {
        if (canWrite && hasDraggedFiles(e) && !e.target.closest('.folder-row')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }
      }}
      onDrop={handleDrop}
    >
      <div className="browser-heading">
        <div>
          <div className="crumbs">
            <a onClick={() => setParent(null)} className="crumb-link">All files</a>
            {data.breadcrumbs.map((b) => (
              <span key={b.id} className="crumb-segment">
                <span aria-hidden="true">/</span>
                <a onClick={() => setParent(b.id)} className="crumb-link">{b.name}</a>
              </span>
            ))}
          </div>
          <h1>{data.current?.name || 'All team files'}</h1>
          <p className="browser-description">
            {data.current
              ? 'Files and folders shared with your team.'
              : 'Browse folders and files shared directly with you.'}
            {parent && <span className="crumb-badge">{accessLabels[data.access] || 'Access'}</span>}
          </p>
        </div>
        <div className="browser-actions">
          <div className="browser-primary-actions">
            {canCreateFolders && (
              <button className="btn-secondary" onClick={openNewFolderModal}>＋ New folder</button>
            )}
            {canWrite && (
              <>
                <button className="btn-primary" onClick={() => fileInput.current?.click()}>
                  <span aria-hidden="true">↑</span> Upload files
                </button>
                <button className="btn-secondary" onClick={() => folderInput.current?.click()}>
                  Upload folder
                </button>
              </>
            )}
            {canWrite && (
              <>
                <input ref={fileInput} type="file" multiple hidden onChange={upload} />
                <input
                  ref={folderInput}
                  type="file"
                  webkitdirectory=""
                  directory=""
                  multiple
                  hidden
                  onChange={upload}
                />
              </>
            )}
          </div>
          {selectedItems.length > 0 && (
            <div className="selected-file-actions" aria-label="Selected item actions">
              <span className="selected-actions-count">
                {selectedItems.length} {selectedItems.length === 1 ? 'item' : 'items'} selected
              </span>
              {selectedFileCount > 0 && (
                <button
                  className="btn-secondary btn-small"
                  onClick={downloadSelected}
                  disabled={bulkDownloading || !!downloadProgress}
                  title={selectedFileCount === 1 ? 'Download the selected file' : 'Download selected files together as a ZIP'}
                >
                  {bulkDownloading
                    ? 'Preparing download…'
                    : selectedFileCount === 1
                      ? 'Download'
                      : `Download as ZIP (${selectedFileCount})`}
                </button>
              )}
              {canExtractSelected && (
                <button
                  className="btn-secondary btn-small"
                  onClick={() => extractArchive(selectedFile)}
                >
                  Extract
                </button>
              )}
              {canRenameSelected && (
                <button
                  className="btn-secondary btn-small"
                  onClick={() => openRename({
                    id: singleSelectedItem.id,
                    name: singleSelectedItem.name,
                    type: singleSelectedItem.type,
                  })}
                >
                  Rename
                </button>
              )}
              {canManageSelectedPermissions &&
                (selectedItems.length === 1 || selectedItems.every((item) => item.type === 'file')) && (
                <button
                  className="btn-share btn-small"
                  onClick={openSelectedPermissions}
                >
                  Permissions ({selectedItems.length === 1 ? 1 : selectedFileCount})
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {storageUsage && (
        <div
          className={`storage-usage-card storage-usage-${storageLevel}`}
          aria-label="Your storage usage"
        >
          <strong>Your storage</strong>
          <span>{fmtSize(storageUsage.usedBytes)} used of {fmtSize(storageUsage.limitBytes)}</span>
          <div
            className="storage-usage-track"
            role="progressbar"
            aria-label="Personal storage used"
            aria-valuemin="0"
            aria-valuemax={storageUsage.limitBytes}
            aria-valuenow={storageUsage.usedBytes}
            aria-valuetext={`${storagePercent.toFixed(0)}% used`}
          >
            <div
              className="storage-usage-fill"
              style={{ width: `${storagePercent}%` }}
            />
          </div>
          <span className="storage-usage-percent">{storagePercent.toFixed(0)}%</span>
        </div>
      )}

      {/* Upload Progress Bar */}
      {uploadProgress && (
        <div className="upload-progress-box">
          <div className="progress-info">
            <span>
              Uploading {uploadProgress.count} {uploadProgress.count === 1 ? 'file' : 'files'}
            </span>
            <span>
              {fmtSize(uploadProgress.loaded)} / {fmtSize(uploadProgress.total)} ({uploadProgress.percent}%)
            </span>
          </div>
          <div className="progress-speed">Upload speed: {formatTransferSpeed(uploadProgress.speed)}</div>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{ width: `${uploadProgress.percent}%` }}
            />
          </div>
        </div>
      )}

      {downloadProgress && (
        <div className="upload-progress-box">
          <div className="progress-info">
            <span>Downloading {downloadProgress.name}</span>
            <span>
              {downloadProgress.total
                ? `${fmtSize(downloadProgress.loaded)} / ${fmtSize(downloadProgress.total)} (${downloadProgress.percent}%)`
                : `${fmtSize(downloadProgress.loaded)} downloaded`}
            </span>
          </div>
          <div className="progress-speed">Download speed: {formatTransferSpeed(downloadProgress.speed)}</div>
          <div
            className="progress-track"
            role="progressbar"
            aria-label={`Downloading ${downloadProgress.name}`}
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={downloadProgress.percent ?? undefined}
          >
            <div
              className={`progress-fill${downloadProgress.percent === null ? ' indeterminate' : ''}`}
              style={{ width: downloadProgress.percent === null ? '35%' : `${downloadProgress.percent}%` }}
            />
          </div>
        </div>
      )}

      {error && <p className="error-alert">{error}</p>}

      {/* Folder Contents Table */}
      <div className="browser-toolbar">
        <label className="browser-search">
          <span aria-hidden="true">⌕</span>
          <input
            type="search"
            placeholder="Search files and folders"
            aria-label="Search files and folders"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </label>
        <span className="item-count">{visibleFolders.length + visibleFiles.length} items</span>
      </div>
      {canWrite && (
        <div
          className={`drop-zone${isDraggingFiles ? ' is-dragging' : ''}`}
          onDragOver={(e) => {
            if (hasDraggedFiles(e)) {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
            }
          }}
          onDrop={handleDrop}
        >
          <span className="drop-zone-icon" aria-hidden="true">↑</span>
          <span aria-live="polite">
            {isDraggingFiles
              ? 'Release to upload files here'
              : <>Drop files here to upload, or <button type="button" onClick={() => fileInput.current?.click()}>browse files</button>
                {' '}or <button type="button" onClick={() => folderInput.current?.click()}>choose a folder</button></>}
          </span>
        </div>
      )}
      <div
        className="table-wrapper browser-table-wrapper"
        onDragOver={(e) => {
          if (hasDraggedFiles(e) && canWrite) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
          }
        }}
        onDrop={canWrite ? handleDrop : undefined}
      >
        <table>
          <thead>
            <tr>
              <th className="selection-cell">
                <input
                  ref={selectAllRef}
                  className="selection-checkbox"
                  type="checkbox"
                  aria-label="Select all files and folders that you can access"
                  checked={selectableItems.length > 0 && selectedVisibleCount === selectableItems.length}
                  disabled={!selectableItems.length}
                  onChange={(e) => toggleAllVisible(e.target.checked)}
                />
              </th>
              <th className="file-name-heading">Name</th>
              <th>Owner</th>
              <th>Size</th>
              <th>Last used</th>
              <th>Access</th>
              <th className="file-details-heading">Details</th>
            </tr>
          </thead>
          <tbody>
            {/* Subfolders */}
            {visibleFolders.map((f) => {
              const folderSelectable = ['read', 'read_write'].includes(f.access);
              const key = `folder:${f.id}`;
              return (
              <tr
                key={`d${f.id}`}
                className="folder-row"
                onContextMenu={(e) => openContextMenu(e, {
                  id: f.id,
                  type: 'folder',
                  name: f.name,
                  sourceFolderId: f.parent_id,
                  team_id: f.team_id,
                  access: f.access,
                  canWrite: f.access === 'read_write' && !!f.parent_id,
                })}
                onDragOver={(e) => handleFolderDragOver(e, f)}
                onDrop={(e) => handleFolderDrop(e, f)}
              >
                <td className="selection-cell">
                  <input
                    className="selection-checkbox"
                    type="checkbox"
                    aria-label={`Select folder ${f.name}`}
                    checked={selectedKeys.has(key)}
                    disabled={!folderSelectable}
                    onChange={(e) => toggleSelection({
                      key,
                      id: f.id,
                      type: 'folder',
                      name: f.name,
                      sourceFolderId: f.parent_id,
                      team_id: f.team_id,
                      access: f.access,
                      canWrite: f.access === 'read_write' && !!f.parent_id,
                    }, e.target.checked)}
                  />
                </td>
                <td>
                  <a onClick={() => setParent(f.id)} className="folder-item-link">
                    <span className="item-type-icon folder-type-icon" aria-hidden="true">▰</span>
                    <strong>{f.name}</strong>
                  </a>
                </td>
                <td className="muted-cell">Folder</td>
                <td className="muted-cell">—</td>
                <td className="last-used-cell">{formatDateTime(f.last_used_at)}</td>
                <td>
                  <span className={`badge access-badge ${f.access === 'read_write' ? 'badge-success' : 'badge-info'}`}>
                    {accessLabels[f.access] || f.access}
                  </span>
                </td>
                <td className="file-details-heading">
                  <button
                    className="btn-secondary btn-small"
                    onClick={() => setDetailsItem({ ...f, type: 'folder' })}
                  >
                    Details
                  </button>
                </td>
              </tr>
            );
            })}

            {/* Files */}
            {visibleFiles.map((file) => {
              const fileCanWrite = file.access === 'read_write';
              const key = `file:${file.id}`;

              return (
                <tr
                  key={`f${file.id}`}
                  className="file-row"
                  onContextMenu={(e) => openContextMenu(e, {
                    id: file.id,
                    type: 'file',
                    name: file.original_name,
                    original_name: file.original_name,
                    size: file.size,
                    folder_id: file.folder_id,
                    team_id: file.team_id || data.current?.team_id,
                    access: file.access,
                    canWrite: file.access === 'read_write',
                  })}
                >
                  <td className="selection-cell">
                    <input
                      className="selection-checkbox"
                      type="checkbox"
                      aria-label={`Select file ${file.original_name}`}
                      checked={selectedKeys.has(key)}
                      onChange={(e) => toggleSelection({
                        key,
                        id: file.id,
                        type: 'file',
                        name: file.original_name,
                        original_name: file.original_name,
                        size: file.size,
                        folder_id: file.folder_id,
                        team_id: file.team_id || data.current?.team_id,
                        access: file.access,
                        canWrite: fileCanWrite,
                      }, e.target.checked)}
                    />
                  </td>
                  <td>
                    <span className="item-type-icon document-type-icon" aria-hidden="true">▤</span>
                    <span className="file-name">{file.original_name}</span>
                  </td>
                  <td>{file.uploaded_by || '—'}</td>
                  <td>{fmtSize(file.size)}</td>
                  <td className="last-used-cell">{formatDateTime(file.last_used_at)}</td>
                  <td>
                    <span className={`badge access-badge ${fileCanWrite ? 'badge-success' : 'badge-info'}`}>
                      {accessLabels[file.access] || file.access}
                    </span>
                  </td>
                  <td className="file-details-heading">
                    <button
                      className="btn-secondary btn-small"
                      onClick={() => setDetailsItem({ ...file, type: 'file' })}
                    >
                      Details
                    </button>
                  </td>
                </tr>
              );
            })}

            {!visibleFolders.length && !visibleFiles.length && (
              <tr>
                <td colSpan="7" className="center-text empty-row">
                  {normalizedSearch
                    ? 'No files or folders match your search.'
                    : parent ? 'This folder is empty.' : 'No folders or files have been shared with you yet.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {contextMenu && (
        <div
          className="file-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          role="menu"
          aria-label={`Actions for ${contextItem.name}`}
          onClick={(e) => e.stopPropagation()}
        >
          {contextItem.type === 'folder' && (
            <button type="button" role="menuitem" onClick={() => runContextAction('open')}>Open</button>
          )}
          {contextItem.type === 'file' && (
            <button type="button" role="menuitem" onClick={() => runContextAction('download')}>Download</button>
          )}
          <button type="button" role="menuitem" onClick={() => runContextAction('details')}>Details</button>
          {contextCanExtract && (
            <button type="button" role="menuitem" onClick={() => runContextAction('extract')}>Extract</button>
          )}
          {contextCanRename && (
            <button type="button" role="menuitem" onClick={() => runContextAction('rename')}>Rename</button>
          )}
          {contextCanManagePermissions && (
            <button type="button" role="menuitem" onClick={() => runContextAction('permissions')}>
              {contextItem.type === 'folder' ? 'Share folder' : 'Share file'}
            </button>
          )}
          {contextCanCompress && (
            <button type="button" role="menuitem" onClick={() => runContextAction('compress')}>Compress</button>
          )}
          {contextCanWrite && (
            <>
              <button type="button" role="menuitem" onClick={() => runContextAction('move')}>Move</button>
              <button type="button" role="menuitem" className="context-danger" onClick={() => runContextAction('delete')}>Delete</button>
            </>
          )}
        </div>
      )}

      {/* Share Folder Dialog */}
      {sharingFolder && (
        <FolderPermissionsDialog
          folder={sharingFolder}
          onClose={() => {
            setSharingFolder(null);
            load();
          }}
        />
      )}

      {permFiles && (
        <BulkFilePermissionsDialog
          files={permFiles}
          onClose={() => setPermFiles(null)}
        />
      )}

      {/* Individual File Permissions Dialog */}
      {permFile && (
        <FilePermissionsDialog
          file={permFile}
          folder={{ id: permFile.folder_id, team_id: permFile.team_id }}
          onClose={() => {
            setPermFile(null);
            load();
          }}
        />
      )}

      {/* Move Confirmation Dialog */}
      {moveItems && (
        <MoveModal
          items={moveItems}
          onClose={() => setMoveItems(null)}
          onMoved={() => {
            setSelectedItems([]);
            load();
          }}
        />
      )}

      {detailsItem && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(e) => {
          if (e.target === e.currentTarget) setDetailsItem(null);
        }}>
          <div className="modal-box">
            <div className="modal-header">
              <h3>{detailsItem.name || detailsItem.original_name}</h3>
              <button className="btn-close" onClick={() => setDetailsItem(null)} aria-label="Close">×</button>
            </div>
            <dl className="file-details">
              {detailRows.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <div className="modal-actions">
              <button className="btn-secondary" onClick={() => setDetailsItem(null)}>Done</button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirm && (
        <div className="modal-backdrop">
          <div className="modal-box">
            <h3>
              {deleteConfirm.items.length === 1
                ? 'Confirm Deletion'
                : `Delete ${deleteConfirm.items.length} selected items?`}
            </h3>
            <p>Permanently delete <strong>{deleteSummary}</strong>?</p>
            {deleteFolderCount > 0 && (
              <p className="confirmation-warning">
                ⚠️ All files and subfolders inside will also be permanently deleted from the disk!
              </p>
            )}
            <div className="modal-actions">
              <button className="btn-secondary" onClick={() => setDeleteConfirm(null)} disabled={deleting}>
                Cancel
              </button>
              <button className="btn-danger" onClick={executeDelete} disabled={deleting}>
                {deleting ? 'Deleting…' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}

      {newFolderModal && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(e) => {
          if (e.target === e.currentTarget && !creatingFolder) setNewFolderModal(false);
        }}>
          <form className="modal-box" onSubmit={createFolder}>
            <div className="modal-header">
              <h3>Create new folder</h3>
              <button
                type="button"
                className="btn-close"
                onClick={() => setNewFolderModal(false)}
                disabled={creatingFolder}
                aria-label="Close"
              >
                ×
              </button>
            </div>
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Folder name"
              aria-label="Folder name"
              autoFocus
              disabled={creatingFolder}
              style={{ width: '100%', marginTop: 12 }}
            />
            <div className="modal-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setNewFolderModal(false)}
                disabled={creatingFolder}
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary" disabled={!newFolderName.trim() || creatingFolder}>
                {creatingFolder ? 'Creating…' : 'Create folder'}
              </button>
            </div>
          </form>
        </div>
      )}

      {duplicateModal && (() => {
        const currentConflict = duplicateModal.conflicts[duplicateModal.index];
        const remainingCount = duplicateModal.conflicts.length - duplicateModal.index;
        return (
          <div className="modal-backdrop" role="presentation" onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setDuplicateModal(null);
              setDuplicateApplyAll(false);
            }
          }}>
            <div className="modal-box" role="dialog" aria-modal="true" aria-labelledby="duplicate-file-title">
              <div className="modal-header">
                <h3 id="duplicate-file-title">File already exists</h3>
                <button
                  type="button"
                  className="btn-close"
                  onClick={() => {
                    setDuplicateModal(null);
                    setDuplicateApplyAll(false);
                  }}
                  aria-label="Close"
                >
                  ×
                </button>
              </div>
              <p style={{ marginTop: 12 }}>
                <strong>{currentConflict.name}</strong> already exists in this folder
                {duplicateModal.conflicts.length > 1 ? ` (${duplicateModal.index + 1} of ${duplicateModal.conflicts.length})` : ''}.
                How would you like to proceed?
              </p>
              {remainingCount > 1 && (
                <label className="row" style={{ marginTop: 10, gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={duplicateApplyAll}
                    onChange={(e) => setDuplicateApplyAll(e.target.checked)}
                  />
                  <span>Apply to all {remainingCount} remaining conflicts</span>
                </label>
              )}
              <div className="modal-actions" style={{ marginTop: 18, flexWrap: 'wrap', gap: 8 }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    setDuplicateModal(null);
                    setDuplicateApplyAll(false);
                  }}
                >
                  Cancel
                </button>
                <button type="button" className="btn-secondary" onClick={() => resolveDuplicate('skip')}>
                  Skip
                </button>
                <button type="button" className="btn-secondary" onClick={() => resolveDuplicate('keep')}>
                  Keep both
                </button>
                <button type="button" className="btn-danger" onClick={() => resolveDuplicate('replace')}>
                  Replace
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {renameItem && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(e) => {
          if (e.target === e.currentTarget && !renaming) setRenameItem(null);
        }}>
          <form className="modal-box" onSubmit={rename}>
            <div className="modal-header">
              <h3>Rename {renameItem.type}</h3>
              <button
                type="button"
                className="btn-close"
                onClick={() => setRenameItem(null)}
                disabled={renaming}
                aria-label="Close"
              >
                ×
              </button>
            </div>
            <label style={{ display: 'block', marginTop: 12 }}>
              <span style={{ display: 'block', marginBottom: 6 }}>Name</span>
              <input
                autoFocus
                maxLength="150"
                value={renameName}
                onChange={(e) => setRenameName(e.target.value)}
                disabled={renaming}
                style={{ width: '100%' }}
              />
            </label>
            <div className="modal-actions">
              <button type="button" className="btn-secondary" onClick={() => setRenameItem(null)} disabled={renaming}>
                Cancel
              </button>
              <button type="submit" className="btn-primary" disabled={renaming || !renameName.trim()}>
                {renaming ? 'Renaming…' : 'Rename'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
