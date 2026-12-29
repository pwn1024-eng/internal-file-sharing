import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api, { errMsg } from '../api';
import ChristmasOverlay from '../components/ChristmasOverlay';

export default function Signup() {
  const [teams, setTeams] = useState([]);
  const [form, setForm] = useState({ username: '', email: '', password: '', teamId: '' });
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => { api.get('/auth/teams').then((r) => setTeams(r.data)); }, []);

  const submit = async (e) => {
    e.preventDefault();
    setError(''); setMsg('');
    try {
      const { data } = await api.post('/auth/signup', { ...form, teamId: form.teamId || null });
      setMsg(data.message);
    } catch (err) {
      setError(errMsg(err));
    }
  };

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  return (
    <main className="christmas-login-shell christmas-signup-shell">
      <ChristmasOverlay />
      <div className="christmas-snow" aria-hidden="true">✦　❄　✧　❄　✦　❄　✧</div>
      <div className="christmas-lights" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /></div>
      <form className="card auth christmas-auth christmas-signup-card" onSubmit={submit}>
        <div className="christmas-badge" aria-hidden="true">🎁</div>
        <p className="christmas-eyebrow">Join the winter workspace</p>
        <h2>Create account</h2>
        <p className="christmas-subtitle">Set up your account and share the holiday spirit.</p>
        {error && <p className="error christmas-error" role="alert">{error}</p>}
        {msg && <p className="success christmas-success" role="status">{msg}</p>}
        <label className="auth-field">
          <span>Username</span>
          <input placeholder="Choose a username" value={form.username} onChange={set('username')} autoComplete="username" required />
        </label>
        <label className="auth-field">
          <span>Email</span>
          <input type="email" placeholder="you@example.com" value={form.email} onChange={set('email')} autoComplete="email" required />
        </label>
        <label className="auth-field">
          <span>Password</span>
          <span className="password-input-wrap">
            <input
              type={showPassword ? 'text' : 'password'}
              placeholder="At least 8 characters"
              value={form.password}
              onChange={set('password')}
              autoComplete="new-password"
              minLength="8"
              required
            />
            <button
              type="button"
              className="password-toggle"
              onClick={() => setShowPassword((visible) => !visible)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              title={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? '🙈' : '👁️'}
            </button>
          </span>
        </label>
        <label className="auth-field">
          <span>Team</span>
          <select value={form.teamId} onChange={set('teamId')}>
            <option value="">Select your team</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <button className="christmas-login-button" type="submit">Create account <span aria-hidden="true">→</span></button>
        <p className="christmas-signup">Already registered? <Link to="/login">Sign in</Link></p>
      </form>
      <div className="christmas-tree" aria-hidden="true">🎄　🎁　🎄</div>
      <footer className="auth-footer">© 2026 Lentera Technologies. All rights reserved.</footer>
    </main>
  );
}

