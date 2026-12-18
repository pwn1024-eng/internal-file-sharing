import { useEffect, useMemo, useRef, useState } from 'react';
import api, { errMsg } from '../api';

const formatTime = (value) => value
  ? new Date(`${value.replace(' ', 'T')}Z`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  : '';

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
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const endRef = useRef(null);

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
    setError('');
  };

  const send = async (event) => {
    event.preventDefault();
    if (!selected || !draft.trim() || loading) return;
    setLoading(true);
    try {
      const { data } = await api.post(`/chat/${selected.id}/messages`, { body: draft });
      setMessages((current) => [...current, data]);
      setDraft('');
      setError('');
      loadPeople();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={`chat-widget ${open ? 'is-open' : ''}`}>
      {open && (
        <section className="chat-panel" aria-label="Direct messages">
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
                    <span>{message.body}</span>
                    <time>{formatTime(message.created_at)}</time>
                  </div>
                ))}
                {!messages.length && <p className="chat-empty">Start the conversation.</p>}
                <div ref={endRef} />
              </div>
              {error && <p className="chat-error">{error}</p>}
              <form className="chat-compose" onSubmit={send}>
                <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={`Message ${selected.username}…`} maxLength="2000" />
                <button type="submit" disabled={!draft.trim() || loading} aria-label="Send message">↑</button>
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
