import React from 'react';
import './App.scss';
import MainView from './MainView';
import { observer } from 'mobx-react-lite';

const App: React.FC = observer(() => {
  React.useEffect(() => {
    const body = document.getElementsByTagName('body') as HTMLCollectionOf<HTMLBodyElement>;

    const ctrlZHandler = (event: KeyboardEvent) => {
      if (event.key === 'z' && (event.metaKey || event.ctrlKey)) {
        event.stopPropagation()
        event.preventDefault()
      }
    }

    if (body.length > 0) {
      body[0].addEventListener('keydown', ctrlZHandler)

      return () => {
        body[0].removeEventListener('keydown', ctrlZHandler)
      }
    }
  }, [])

  return (
    <MainView />
  )
})

export default App;
