import { registerRootComponent } from 'expo';
// Background location task must be defined at startup, before any screen.
import './src/tracking';

import App from './App';

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
