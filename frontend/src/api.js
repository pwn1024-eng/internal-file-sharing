import axios from 'axios';

const api = axios.create({ baseURL: import.meta.env.VITE_API_URL || '/api' });

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (r) => r,
  (e) => {
    if (e.response?.status === 401 && location.pathname !== '/login') {
      localStorage.removeItem('token');
      location.href = e.response?.data?.code === 'SUPER_ADMIN_SESSION_REPLACED'
        ? `/login?reason=${encodeURIComponent(e.response.data.error || 'super-admin-session-replaced')}`
        : '/login';
    }
    return Promise.reject(e);
  }
);

export const errMsg = (e) => e.response?.data?.error || 'Something went wrong';
export default api;

