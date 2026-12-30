import { useEffect, useMemo, useRef, useState } from 'react';
import api, { errMsg } from '../api';

const ALLOWED_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/avif',
]);

const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🎉'];

const ALLOWED_IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|avif)$/i;

const formatTime = (value) => value
  ? new Date(`${value.replace(' ', 'T')}Z`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  : '';

const isAllowedImageFile = (file) => {
  if (!file) return false;
  const type = String(file.type || '').toLowerCase();
  if (type && ALLOWED_IMAGE_TYPES.has(type)) return true;
  if (!type && ALLOWED_IMAGE_EXT_RE.test(file.name || '')) return true;
  return false;
};

async function convertBlobToPng(blob) {
  if (blob.type === 'image/png') return blob;
  const bitmapUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Failed to decode image'));
      image.src = bitmapUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    return await new Promise((resolve, reject) => {
      canvas.toBlob((pngBlob) => {
        if (pngBlob) resolve(pngBlob);
        else reject(new Error('Failed to convert image to PNG'));
      }, 'image/png');
    });
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

function ChatMessageImage({ messageId, imageName, onError }) {
  const [src, setSrc] = useState('');
  const [blobData, setBlobData] = useState(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl = '';
    api.get(`/chat/messages/${messageId}/image`, { responseType: 'blob' })
      .then(({ data }) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(data);
        setBlobData(data);
        setSrc(objectUrl);
      })
      .catch(() => {
        if (active) setSrc('');
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [messageId]);

  const copyImage = async () => {
    if (!blobData) return;
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      onError('Copy image requires HTTPS or localhost in this browser');
      return;
    }
    try {
      const pngBlob = await convertBlobToPng(blobData);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onError('Unable to copy image to clipboard');
    }
  };

  const downloadImage = () => {
    if (!src) return;
    const link = document.createElement('a');
    link.href = src;
    link.download = imageName || 'chat-image.png';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  if (!src) {
    return <div className="chat-image-loading">Loading image…</div>;
  }

  return (
    <div className="chat-image-wrap">
      <img src={src} alt={imageName || 'Shared image'} className="chat-image" />
      <div className="chat-image-actions">
        <button
          type="button"
          className="chat-copy-image-btn"
          onClick={copyImage}
          title="Copy image to clipboard"
        >
          {copied ? '✓ Copied' : '⎘ Copy image'}
        </button>
        <button
          type="button"
          className="chat-copy-image-btn"
          onClick={downloadImage}
          title="Download image"
        >
          ⬇ Download
        </button>
      </div>
    </div>
  );
}

function UserRow({ user, unread, onClick }) {
  return (
    <button className={`chat-user ${unread ? 'has-unread' : ''}`} onClick={onClick}>
      <span className="chat-avatar">{user.username.slice(0, 1).toUpperCase()}</span>
      <span className="chat-user-copy"><strong>{user.username}</strong><small>{unread ? 'New message' : (user.team_name || user.role.replace(/_/g, ' '))}</small></span>
      {unread ? <span className="chat-unread-dot" aria-label="Unread message" /> : <span className="chat-chevron">›</span>}
    </button>
  );
}

export default function ChatWidget() {
  const [open, setOpen] = useState(false);
  const [users, setUsers] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [selected, setSelected] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [pendingImage, setPendingImage] = useState(null);
  const [pendingPreview, setPendingPreview] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [reactionPickerFor, setReactionPickerFor] = useState(null);
  const endRef = useRef(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (!pendingImage) {
      setPendingPreview('');
      return undefined;
    }
    const url = URL.createObjectURL(pendingImage);
    setPendingPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [pendingImage]);

  const loadPeople = async () => {
    try {
      const [{ data: people }, { data: recent }] = await Promise.all([
        api.get('/chat/users'),
        api.get('/chat/conversations'),
      ]);
      setUsers(people);
      setConversations(recent);
    } catch (e) {
      setError(errMsg(e));
    }
  };

  useEffect(() => {
    if (!open) return undefined;
    loadPeople();
    const timer = window.setInterval(loadPeople, 10000);
    return () => window.clearInterval(timer);
  }, [open]);

  const loadMessages = async (quiet = false) => {
    if (!selected) return;
    try {
      const { data } = await api.get(`/chat/${selected.id}/messages`);
      setMessages(data.messages);
      loadPeople();
      if (!quiet) setError('');
    } catch (e) {
      if (!quiet) setError(errMsg(e));
    }
  };

  useEffect(() => {
    if (!selected) return undefined;
    loadMessages();
    const timer = window.setInterval(() => loadMessages(true), 5000);
    return () => window.clearInterval(timer);
  }, [selected?.id]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, selected]);

  const filteredUsers = useMemo(() => users.filter((item) =>
    item.username.toLowerCase().includes(search.toLowerCase())
  ), [users, search]);
  const unreadChats = conversations.filter((item) => item.unread_count > 0);
  const recentChats = conversations.filter((item) => item.unread_count === 0);

  const chooseUser = (user) => {
    setSelected(user);
    setPendingImage(null);
    setError('');
  };

  const attachImageFile = (file) => {
    if (!file) return;
    if (!isAllowedImageFile(file)) {
      setError('Only images are allowed in chat. Videos and other files cannot be sent.');
      return;
    }
    setError('');
    setPendingImage(file);
  };

  const handleFileChange = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) attachImageFile(file);
  };

  const handlePaste = (event) => {
    const items = Array.from(event.clipboardData?.items || []);
    const imageItem = items.find((item) => item.kind === 'file');
    if (!imageItem) return;
    const file = imageItem.getAsFile();
    if (file) {
      event.preventDefault();
      attachImageFile(file);
    }
  };

  const handleDrop = (event) => {
    event.preventDefault();
    const file = event.dataTransfer?.files?.[0];
    if (file) attachImageFile(file);
  };

  const toggleReaction = async (messageId, emoji) => {
    try {
      const { data } = await api.post(`/chat/messages/${messageId}/reactions`, { emoji });
      setMessages((current) => current.map((msg) => (
        msg.id === messageId ? { ...msg, reactions: data.reactions || [] } : msg
      )));
      setReactionPickerFor(null);
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const send = async (event) => {
    event.preventDefault();
    if (!selected || (!draft.trim() && !pendingImage) || loading) return;
    setLoading(true);
    try {
      let response;
      if (pendingImage) {
        const formData = new FormData();
        if (draft.trim()) formData.append('body', draft.trim());
        formData.append('image', pendingImage, pendingImage.name || 'pasted-image.png');
        response = await api.post(`/chat/${selected.id}/messages`, formData);
      } else {
        response = await api.post(`/chat/${selected.id}/messages`, { body: draft });
      }
      setMessages((current) => [...current, response.data]);
      setDraft('');
      setPendingImage(null);
      setError('');
      loadPeople();
      window.dispatchEvent(new Event('storage-updated'));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={`chat-widget ${open ? 'is-open' : ''}`}>
      {open && (
        <section
          className="chat-panel"
          aria-label="Direct messages"
          onDragOver={(e) => { if (selected) e.preventDefault(); }}
          onDrop={(e) => { if (selected) handleDrop(e); }}
        >
          <header className="chat-panel-header">
            <div>
              <span className="chat-eyebrow">DIRECT MESSAGES</span>
              <h2>{selected ? selected.username : 'Chat with a teammate'}</h2>
            </div>
            {selected && <button className="chat-back" onClick={() => setSelected(null)} aria-label="Choose another user">←</button>}
          </header>
          {!selected ? (
            <div className="chat-user-picker">
              <p className="chat-intro">Pick a user to start a private conversation.</p>
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search people…" aria-label="Search people" />
              {unreadChats.length > 0 && (
                <section className="chat-section">
                  <div className="chat-section-heading"><strong>Unread</strong><span>{unreadChats.length}</span></div>
                  {unreadChats.map((item) => <UserRow key={`unread-${item.id}`} user={item} unread onClick={() => chooseUser(item)} />)}
                </section>
              )}
              {recentChats.length > 0 && (
                <section className="chat-section">
                  <div className="chat-section-heading"><strong>Recent chats</strong><span>{recentChats.length}</span></div>
                  {recentChats.map((item) => <UserRow key={`recent-${item.id}`} user={item} onClick={() => chooseUser(item)} />)}
                </section>
              )}
              <div className="chat-section-heading chat-people-heading"><strong>People</strong><span>Start new</span></div>
              <div className="chat-user-list">
                {filteredUsers.filter((item) => !conversations.some((chat) => chat.id === item.id)).map((item) => (
                  <button className="chat-user" key={item.id} onClick={() => setSelected(item)}>
                    <span className="chat-avatar">{item.username.slice(0, 1).toUpperCase()}</span>
                    <span><strong>{item.username}</strong><small>{item.team_name || item.role.replace(/_/g, ' ')}</small></span>
                    <span className="chat-chevron">›</span>
                  </button>
                ))}
                {!filteredUsers.length && <p className="chat-empty">No active users found.</p>}
              </div>
            </div>
          ) : (
            <>
              <div className="chat-open-status"><span className="chat-online-dot" /> Open conversation with {selected.username}</div>
              <div className="chat-messages">
                {messages.map((message) => (
                  <div className={`chat-message ${message.sender_id === selected.id ? 'is-incoming' : 'is-outgoing'}`} key={message.id}>
                    {message.has_image && (
                      <ChatMessageImage
                        messageId={message.id}
                        imageName={message.image_name}
                        onError={setError}
                      />
                    )}
                    {message.body && <span>{message.body}</span>}
                    <div className="chat-message-meta">
                      <time>{formatTime(message.created_at)}</time>
                      <button
                        type="button"
                        className="chat-react-trigger"
                        onClick={() => setReactionPickerFor((cur) => (cur === message.id ? null : message.id))}
                        title="Add reaction"
                        aria-label="Add reaction"
                      >
                        ☺+
                      </button>
                    </div>
                    {reactionPickerFor === message.id && (
                      <div className="chat-reaction-picker" role="toolbar" aria-label="Choose reaction">
                        {REACTION_EMOJIS.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            className="chat-reaction-option"
                            onClick={() => toggleReaction(message.id, emoji)}
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    )}
                    {message.reactions?.length > 0 && (
                      <div className="chat-reactions-list">
                        {message.reactions.map((r) => (
                          <button
                            key={r.emoji}
                            type="button"
                            className={`chat-reaction-pill ${r.reacted ? 'is-reacted' : ''}`}
                            onClick={() => toggleReaction(message.id, r.emoji)}
                            title="Toggle reaction"
                          >
                            <span>{r.emoji}</span>
                            <small>{r.count}</small>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
                {!messages.length && <p className="chat-empty">Start the conversation or paste an image.</p>}
                <div ref={endRef} />
              </div>
              {error && <p className="chat-error">{error}</p>}
              {pendingPreview && (
                <div className="chat-image-preview">
                  <img src={pendingPreview} alt={pendingImage?.name || 'Image preview'} />
                  <div className="chat-image-preview-meta">
                    <strong>{pendingImage?.name || 'Pasted image'}</strong>
                    <small>{Math.max(1, Math.round((pendingImage?.size || 0) / 1024))} KB</small>
                  </div>
                  <button
                    type="button"
                    className="chat-image-remove"
                    onClick={() => setPendingImage(null)}
                    aria-label="Remove image"
                  >
                    ×
                  </button>
                </div>
              )}
              <form className="chat-compose" onSubmit={send}>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/gif,image/webp,image/bmp,image/avif"
                  onChange={handleFileChange}
                  hidden
                />
                <button
                  type="button"
                  className="chat-attach-btn"
                  onClick={() => fileInputRef.current?.click()}
                  title="Send image (images only)"
                  aria-label="Send image"
                  disabled={loading}
                >
                  🖼
                </button>
                <input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onPaste={handlePaste}
                  placeholder={`Message or paste image…`}
                  maxLength="2000"
                />
                <button type="submit" disabled={(!draft.trim() && !pendingImage) || loading} aria-label="Send message">↑</button>
              </form>
            </>
          )}
        </section>
      )}
      <button className="chat-launcher" onClick={() => setOpen((current) => !current)} aria-label={open ? 'Close chat' : 'Open chat'}>
        <span aria-hidden="true">{open ? '×' : '✦'}</span><strong>{open ? 'Close' : 'Chat'}</strong>
      </button>
    </div>
  );
}
