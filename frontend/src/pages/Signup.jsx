import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api, { errMsg } from '../api';

export default function Signup() {
  const [teams, setTeams] = useState([]);
  const [form, setForm] = useState({ username: '', email: '', password: '', teamId: '' });
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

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
    <form className="card auth" onSubmit={submit}>
      <h2>Create account</h2>
      {error && <p className="error">{error}</p>}
      {msg && <p className="success">{msg}</p>}
      <input placeholder="Username" value={form.username} onChange={set('username')} required />
      <input type="email" placeholder="Email" value={form.email} onChange={set('email')} required />
      <input type="password" placeholder="Password (min 8 chars)" value={form.password} onChange={set('password')} required />
      <select value={form.teamId} onChange={set('teamId')}>
        <option value="">Select your team</option>
        {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
      <button type="submit">Sign up</button>
      <p>Already registered? <Link to="/login">Sign in</Link></p>
    </form>
  );
}

