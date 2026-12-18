// Unified API exports - single source of truth
export { default as api } from './index';

// Team Member APIs
export { teamMembersAPI, getAllTeamMembers, getTeamMemberById, createTeamMember, updateTeamMember, deleteTeamMember } from './teamMembersAPI';

// Attendance APIs  
export { default as attendanceAPI } from './attendanceAPI';

// Leave APIs
export { default as leaveAPI } from './leaveAPI';


export { authAPI } from './authAPI';

// Reports APIs
export { 
  reportsAPI, 
  getProjectReports, 
  getTaskReports, 
  getTeamProductivity 
} from './reportsAPI';

// Projects APIs
export { 
  projectsAPI, 
  getAllProjects, 
  getProjectById, 
  createProject, 
  updateProject, 
  deleteProject, 
  getProjectTasks, 
  createProjectTask, 
  updateProjectTask, 
  deleteProjectTask, 
  getProjectStats 
} from './projectsAPI';

// Tasks APIs
export { 
  tasksAPI 
} from './tasksAPI';

// Main API functions from api.ts
export {
  settingsAPI,
  adminAPI
} from '../api';