import { createContext, useContext } from 'react';

export interface Team {
  id: string;
  name: string;
  role: 'admin' | 'member';
  isPersonal?: boolean;
}

interface TeamContextType {
  activeTeam: Team | null;
  userTeams: Team[];
  setActiveTeam: (team: Team) => void;
  refreshTeams: () => Promise<void>;
  loading: boolean;
  error: Error | null;
  sessionScope: number;
}

export const TeamContext = createContext<TeamContextType>({
  activeTeam: null,
  userTeams: [],
  setActiveTeam: () => {},
  refreshTeams: async () => {},
  loading: true,
  error: null,
  sessionScope: 0,
});

export const useTeam = () => useContext(TeamContext);
