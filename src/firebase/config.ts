
import { initializeApp } from 'firebase/app'
import { connectAuthEmulator, getAuth } from 'firebase/auth'
import {
  connectFirestoreEmulator,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore'

// Los valores se toman de variables de entorno (.env).
const useEmulators =
  import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true'

export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: useEmulators
    ? 'demo-contability-test'
    : import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}

// Validar las variables de configuración.
const missing = Object.entries(firebaseConfig)
  .filter(([, value]) => !value)
  .map(([key]) => key)

if (missing.length > 0) {
  throw new Error(
    `Faltan variables de entorno de Firebase: ${missing.join(', ')}. ` +
    'Revisa tu archivo .env y reinicia npm run dev.'
  )
}

export const app = initializeApp(firebaseConfig)
export const auth = getAuth(app)
// Caché local persistente (IndexedDB): la PWA muestra los últimos datos sin conexión
// y envía los cambios pendientes al reconectar. Funciona con varias pestañas abiertas.
// Si el navegador no la admite (p. ej. modo privado), se usa la caché en memoria.
function createDb(): Firestore {
  try {
    return initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    })
  } catch (error) {
    console.warn('Sin caché persistente de Firestore; se usará la caché en memoria.', error)
    return getFirestore(app)
  }
}

export const db = createDb()

// Conexiones locales, únicamente cuando se habilitan explícitamente.
if (useEmulators) {
  // El puerto se puede cambiar si el 8080 está ocupado (p. ej. por Jenkins o Tomcat).
  const [host, port] = (import.meta.env.VITE_FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':')
  connectFirestoreEmulator(db, host, Number(port))

  connectAuthEmulator(auth, 'http://127.0.0.1:9099', {
    disableWarnings: true,
  })

  console.info('Firebase conectado a los emuladores locales')
}
