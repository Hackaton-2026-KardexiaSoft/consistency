// Servidor simulado del proveedor externo (ERS v0.3, IE-03; RF-ADM-07, CU-13).
// Sin dependencias: node provider-mock/server.mjs   (PORT=4010 y HOST=127.0.0.1 por defecto)
// Lee datos/*.json en cada petición, así que se pueden editar en vivo durante la demo.
// Las horas recibidas viven en memoria: se pierden al reiniciar el servidor.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
export const VERSION = '1.0'
export const BASE = '/v1'
export const MAX_BODY_BYTES = 2 * 1024 * 1024

const FECHA = /^\d{4}-\d{2}-\d{2}$/
const PERIODO = /^\d{4}-(0[1-9]|1[0-2])$/
const esTexto = (v) => typeof v === 'string'
const esNumero = (v) => typeof v === 'number' && Number.isFinite(v)
const mayor = (v) => String(v ?? '').split('.')[0]

function leerJson(ruta) {
  const texto = readFileSync(join(HERE, ruta), 'utf8')
  try {
    return JSON.parse(texto)
  } catch (e) {
    throw Object.assign(new Error(`${ruta} no es JSON válido: ${e.message}`), { status: 500 })
  }
}

// Un registro de horas aprobadas (contrato v1, $defs.RegistroHoras). Devuelve el error o null.
export function validarRegistro(r, periodo) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return 'El registro no es un objeto'
  if (!esTexto(r.blockId) || !r.blockId.trim()) return 'Falta blockId'
  if (!esTexto(r.userId) || !r.userId.trim()) return 'Falta userId'
  for (const k of ['userEmail', 'clientId', 'clientRfc', 'process', 'approvedBy']) {
    if (!esTexto(r[k])) return `${k} debe ser texto`
  }
  if (!r.process.trim()) return 'Falta process'
  if (!esTexto(r.date) || !FECHA.test(r.date)) return 'date debe tener el formato AAAA-MM-DD'
  if (!r.date.startsWith(`${periodo}-`)) return `La fecha ${r.date} no cae en el periodo ${periodo}`
  if (!esNumero(r.minutes) || r.minutes < 0) return 'minutes debe ser un número mayor o igual a 0'
  if (r.frozenLevel !== null && !(Number.isInteger(r.frozenLevel) && r.frozenLevel >= 1 && r.frozenLevel <= 6)) {
    return 'frozenLevel debe ser un entero de 1 a 6 o null'
  }
  for (const k of ['frozenHourlyCost', 'frozenCost']) {
    if (r[k] !== null && (!esNumero(r[k]) || r[k] < 0)) return `${k} debe ser un número mayor o igual a 0 o null`
  }
  if (r.approvedAt !== null && !Number.isInteger(r.approvedAt)) return 'approvedAt debe ser un entero (ms) o null'
  return null
}

// El sobre del envío (contrato v1, $defs.EnvioHorasAprobadas). Devuelve el error o null.
export function validarEnvio(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'El cuerpo debe ser un objeto JSON'
  if (mayor(body.version) !== mayor(VERSION)) {
    return `Versión de contrato no soportada: ${body.version ?? '(sin versión)'}. Este proveedor acepta ${mayor(VERSION)}.x`
  }
  if (!esTexto(body.periodo) || !PERIODO.test(body.periodo)) return 'periodo debe tener el formato AAAA-MM'
  if (!esTexto(body.enviadoPor) || !body.enviadoPor.trim()) return 'Falta enviadoPor'
  if (!Array.isArray(body.registros) || !body.registros.length) return 'El envío no trae registros'
  const t = body.totales
  if (!t || typeof t !== 'object' || !esNumero(t.registros) || !esNumero(t.minutos) || !esNumero(t.costo)) {
    return 'totales debe traer registros, minutos y costo'
  }
  return null
}

// Firma estable de un registro plano, para saber si un reenvío trae cambios.
const firma = (r) => JSON.stringify(Object.keys(r).sort().map((k) => [k, r[k]]))

function totalesDe(registros) {
  let minutos = 0
  let costo = 0
  for (const r of registros) {
    if (esNumero(r?.minutes)) minutos += r.minutes
    if (esNumero(r?.frozenCost)) costo += r.frozenCost
  }
  return { registros: registros.length, minutos, costo: Math.round(costo * 100) / 100 }
}

function leerCuerpo(req) {
  return new Promise((ok, falla) => {
    const partes = []
    let tam = 0
    let excedido = false
    req.on('data', (c) => {
      tam += c.length
      if (tam > MAX_BODY_BYTES) excedido = true
      if (!excedido) partes.push(c)
    })
    req.on('end', () => (excedido ? falla(Object.assign(new Error('Cuerpo mayor a 2 MB'), { status: 413 })) : ok(Buffer.concat(partes).toString('utf8'))))
    req.on('error', falla)
  })
}

const INDICE = {
  nombre: 'Proveedor externo (simulado)',
  contrato: `${BASE}/contrato`,
  endpoints: [`GET ${BASE}/clientes`, `GET ${BASE}/colaboradores`, `POST ${BASE}/horas-aprobadas`, `GET ${BASE}/horas-aprobadas?periodo=AAAA-MM`, `GET ${BASE}/contrato`],
}

/**
 * Crea el servidor sin abrir el puerto.
 * opciones.datos: { clientes, colaboradores } fijos (pruebas); si no, se leen de datos/*.json.
 * opciones.log: false para no escribir una línea por petición.
 */
export function createProviderServer(opciones = {}) {
  const cargar = (nombre) => (opciones.datos ? opciones.datos[nombre] ?? [] : leerJson(`datos/${nombre}.json`))
  const recibidas = new Map() // blockId → { registro, periodo, firma, recibidoEn, acuse }
  let folio = 0

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const ruta = url.pathname.replace(/\/+$/, '') || '/'
    const enviar = (status, cuerpo) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Contrato-Version': VERSION,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'X-Contrato-Version',
      })
      res.end(JSON.stringify(cuerpo, null, 2))
      if (opciones.log !== false) console.log(`${new Date().toLocaleTimeString('es-MX')}  ${req.method} ${url.pathname}${url.search} → ${status}`)
    }
    const error = (status, mensaje, detalles) => enviar(status, { version: VERSION, error: mensaje, ...(detalles ? { detalles } : {}) })

    try {
      if (req.method === 'OPTIONS') {
        const cabeceras = {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
          'Access-Control-Max-Age': '600',
        }
        // Chrome y Brave piden este permiso cuando una página llama a 127.0.0.1 (Private Network Access).
        if (req.headers['access-control-request-private-network']) cabeceras['Access-Control-Allow-Private-Network'] = 'true'
        res.writeHead(204, cabeceras)
        res.end()
        return
      }

      if (req.method === 'GET' && (ruta === '/' || ruta === BASE)) return enviar(200, { version: VERSION, ...INDICE })
      if (req.method === 'GET' && ruta === `${BASE}/contrato`) return enviar(200, leerJson('contrato/v1.json'))
      if (req.method === 'GET' && ruta === `${BASE}/clientes`) {
        return enviar(200, { version: VERSION, generadoEn: new Date().toISOString(), datos: cargar('clientes') })
      }
      if (req.method === 'GET' && ruta === `${BASE}/colaboradores`) {
        return enviar(200, { version: VERSION, generadoEn: new Date().toISOString(), datos: cargar('colaboradores') })
      }

      if (ruta === `${BASE}/horas-aprobadas` && req.method === 'GET') {
        const periodo = url.searchParams.get('periodo') ?? ''
        if (periodo && !PERIODO.test(periodo)) return error(400, 'periodo debe tener el formato AAAA-MM')
        const datos = [...recibidas.values()].filter((x) => !periodo || x.periodo === periodo).map((x) => x.registro)
        return enviar(200, { version: VERSION, periodo, totales: totalesDe(datos), datos })
      }

      if (ruta === `${BASE}/horas-aprobadas` && req.method === 'POST') {
        let body
        try {
          body = JSON.parse(await leerCuerpo(req))
        } catch (e) {
          if (e.status === 413) return error(413, e.message)
          return error(400, 'El cuerpo no es JSON válido')
        }
        const problema = validarEnvio(body)
        if (problema) return error(400, problema)

        folio += 1
        const acuse = `ACU-${body.periodo}-${String(folio).padStart(4, '0')}`
        const recibidoEn = new Date().toISOString()
        const resultado = { nuevos: 0, actualizados: 0, duplicados: 0, rechazados: [] }
        body.registros.forEach((r, indice) => {
          const motivo = validarRegistro(r, body.periodo)
          if (motivo) {
            resultado.rechazados.push({ indice, blockId: esTexto(r?.blockId) ? r.blockId : '', error: motivo })
            return
          }
          const f = firma(r)
          const previo = recibidas.get(r.blockId)
          if (previo && previo.firma === f) {
            resultado.duplicados += 1
            return
          }
          resultado[previo ? 'actualizados' : 'nuevos'] += 1
          recibidas.set(r.blockId, { registro: r, periodo: body.periodo, firma: f, recibidoEn, acuse })
        })

        const advertencias = []
        const calculados = totalesDe(body.registros)
        const t = body.totales
        if (t.registros !== calculados.registros || Math.abs(t.minutos - calculados.minutos) > 0.01 || Math.abs(t.costo - calculados.costo) > 0.01) {
          advertencias.push(
            `Los totales enviados (${t.registros} registros, ${t.minutos} min, $${t.costo}) no coinciden con los registros (${calculados.registros}, ${calculados.minutos} min, $${calculados.costo}).`
          )
        }
        return enviar(200, { version: VERSION, acuse, periodo: body.periodo, recibidos: body.registros.length, ...resultado, advertencias })
      }

      if ([`${BASE}/clientes`, `${BASE}/colaboradores`, `${BASE}/contrato`, `${BASE}/horas-aprobadas`].includes(ruta)) {
        return error(405, `Método ${req.method} no permitido en ${ruta}`)
      }
      return error(404, `No existe ${ruta}. Rutas disponibles: ${INDICE.endpoints.join(', ')}`)
    } catch (e) {
      console.error(e)
      return error(e.status ?? 500, e.status ? e.message : `Error interno del proveedor: ${e.message}`)
    }
  })
  server.recibidas = recibidas
  return server
}

const esPrincipal = !!process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()

if (esPrincipal) {
  const port = Number(process.env.PORT) || 4010
  const host = process.env.HOST || '127.0.0.1'
  const server = createProviderServer()
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') console.error(`El puerto ${port} ya está en uso. Define otro en la variable PORT y ajusta VITE_PROVIDER_URL.`)
    else console.error(e)
    process.exit(1)
  })
  server.listen(port, host, () => {
    console.log(`Proveedor simulado (contrato v${VERSION}) en http://${host}:${port}${BASE}`)
    for (const e of INDICE.endpoints) console.log(`  ${e}`)
    console.log('Datos de prueba: provider-mock/datos/*.json (se releen en cada petición). Ctrl+C para salir.')
  })
}
