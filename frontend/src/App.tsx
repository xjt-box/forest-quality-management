import { ConfigProvider } from 'antd'
import { BrowserRouter } from 'react-router-dom'
import { APP_BASENAME } from './config/appBase'
import { ProjectProvider } from './production/ProjectContext'
import { AppRouter } from './router'
import { commandTheme } from './styles/theme'
import './styles/tokens.css'

export default function App() {
  return (
    <ConfigProvider theme={commandTheme}>
      <BrowserRouter basename={APP_BASENAME}>
        <ProjectProvider>
          <AppRouter />
        </ProjectProvider>
      </BrowserRouter>
    </ConfigProvider>
  )
}
