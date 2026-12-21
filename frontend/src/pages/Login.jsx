import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { errMsg } from '../api';

export default function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const [form, setForm] = useState({ username: '', password: '' });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [passwordInvalid, setPasswordInvalid] = useState(false);
  const passwordRef = useRef(null);
  const [notice] = useState(() => {
    const reason = new URLSearchParams(window.location.search).get('reason');
    return reason && reason !== 'super-admin-session-replaced'
      ? reason
      : reason ? 'Your super admin session was ended because another super admin login was made from a different device.' : '';
  });

  const submit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setPasswordInvalid(false);
    setError('');
    try {
      const data = await login(form.username.trim(), form.password);
      if (data.replacedSession) {
        window.alert(`Previous super admin session logged out from ${data.replacedSession.device} (${data.replacedSession.ip}).`);
      }
      // Replace the login entry so browser back gestures return to the prior
      // application page instead of reopening the login screen.
      nav('/', { replace: true });
    } catch (err) {
      setError(errMsg(err));
      setPasswordInvalid(true);
      passwordRef.current?.focus();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className={`card auth ${passwordInvalid ? 'auth-password-invalid' : ''}`} onSubmit={submit}>
      <h2>Sign in</h2>
      {notice && <p className="info">{notice}</p>}
      {error && <p className="error">{error}</p>}
      <input placeholder="Username or email" value={form.username}
        onChange={(e) => setForm({ ...form, username: e.target.value })} required />
      <input ref={passwordRef} className={passwordInvalid ? 'input-invalid' : ''} type="password" placeholder="Password" value={form.password}
        onChange={(e) => { setPasswordInvalid(false); setError(''); setForm({ ...form, password: e.target.value }); }} aria-invalid={passwordInvalid} required />
      <button type="submit" disabled={submitting}>{submitting ? <><span className="button-spinner" /> Signing in…</> : 'Login'}</button>
      <p>No account? <Link to="/signup">Sign up</Link></p>
    </form>
  );
}

