import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Archive,
  Columns3,
  Moon,
  Settings2,
  Sun,
  Users,
  Workflow,
} from 'lucide-react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { api } from './api';
import { Modal } from './components/Modal';
import { AssigneeManager, StateManager } from './components/Managers';
import { ToastProvider, useToasts } from './components/Toast';
import { ArchivePage } from './pages/Archive';
import { Board } from './pages/Board';

type Theme = 'light' | 'dark';

function initialTheme(): Theme {
  const stored = localStorage.getItem('flowboard-theme');
  if (stored === 'light' || stored === 'dark') return stored;
  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

export default function App() {
  return (
    <ToastProvider>
      <AppContent />
    </ToastProvider>
  );
}

function AppContent() {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [manager, setManager] = useState<'assignees' | 'states' | null>(null);
  const { push } = useToasts();
  const { data: activeTasks = [] } = useQuery({
    queryKey: ['tasks', false],
    queryFn: ({ signal }) => api.tasks(false, signal),
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('flowboard-theme', theme);
  }, [theme]);
  const notify = (message: string, error = false) =>
    push(error ? 'error' : 'success', message);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <span className="brand-mark">
            <Columns3 size={21} />
          </span>
          <div>
            <strong>Flowboard</strong>
            <small>Shared workspace</small>
          </div>
        </div>
        <nav aria-label="Primary navigation">
          <NavLink to="/board">
            <Workflow size={17} />
            Board
          </NavLink>
          <NavLink to="/archive">
            <Archive size={17} />
            Archive
          </NavLink>
        </nav>
        <div className="header-actions">
          <button
            className="button ghost"
            aria-label="Assignees"
            onClick={() => setManager('assignees')}
          >
            <Users size={17} aria-hidden="true" />
            <span>Assignees</span>
          </button>
          <button
            className="button ghost"
            aria-label="Workflow"
            onClick={() => setManager('states')}
          >
            <Settings2 size={17} aria-hidden="true" />
            <span>Workflow</span>
          </button>
          <button
            className="icon-button theme-toggle"
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          >
            {theme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}
          </button>
        </div>
      </header>
      <div className="route-content">
        <Routes>
          <Route path="/board" element={<Board notify={notify} />} />
          <Route path="/archive" element={<ArchivePage notify={notify} />} />
          <Route path="*" element={<Navigate to="/board" replace />} />
        </Routes>
      </div>
      {manager === 'assignees' && (
        <Modal title="Manage assignees" onClose={() => setManager(null)} wide>
          <AssigneeManager tasks={activeTasks} notify={notify} />
        </Modal>
      )}
      {manager === 'states' && (
        <Modal title="Manage workflow" onClose={() => setManager(null)} wide>
          <StateManager tasks={activeTasks} notify={notify} />
        </Modal>
      )}
    </div>
  );
}
