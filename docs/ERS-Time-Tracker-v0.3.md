# ERS: Sistema de Time Tracker y Costeo para Despacho Contable

3 de diciembre de 2026 · Juan

Especificación de Requerimientos de Software, versión 0.3 (base para el hackatón del 4 de diciembre de 2026), estructurada según ISO/IEC/IEEE 29148:2018.

## Resumen ejecutivo

**Qué se construye.** Un sistema que mide el tiempo de cada colaborador, lo clasifica por cliente y servicio, lo hace conciliar al colaborador y aprobar al coordinador, y con eso calcula cuánto cuesta atender a cada cliente frente a lo que paga. Sustituirá a LemonSuite.

**Decisiones confirmadas (3 dic. 2026):**

- La base es SISCONINT, con lo mejor de Contability\_Project; sus autores autorizaron el uso total del código.
- El agente de captura (ActivityWatch + conector) es solo para la demo, en Windows y preparado para Brave. No habrá acceso al Escritorio Remoto.
- Cuando hay inactividad, el colaborador registra por qué salió y, si salió del despacho, sube una foto o evidencia. Al final de la jornada puede ajustar sus registros de actividad fuera de pantalla.
- La planeación es mixta: cada contador tiene clientes fijos y el coordinador puede asignar o reasignar órdenes.
- Las obligaciones fiscales de cada cliente generan su calendario y sus órdenes (anexo A.2).
- Cobranza recomendada: **iguala mensual por paquete de servicios**, calculada por indicadores de volumen del cliente, más **servicios extraordinarios cotizados aparte**, todo con contrato escrito y ajuste anual (anexo A.1).
- Aspel se desconoce: la clasificación no depende de él.
- Todos los datos (costos, clientes, obligaciones, proveedor) son de prueba.

**Entrega.** Mañana. El plan de construcción en un día, con varias personas trabajando en paralelo con Claude y otras IA, está en el anexo A.4.

## 1. Introducción

### 1.1 Propósito

Este documento especifica los requerimientos del **Sistema de Time Tracker y Costeo (STC)** para un despacho contable. Está dirigido al equipo de desarrollo del hackatón, al despacho (dueña, coordinadores y contadores) y a quien evalúe la entrega. Es la base para diseñar, construir, probar y aceptar el sistema.

### 1.2 Alcance

El STC captura de forma automática la actividad de cada colaborador en su PC, la clasifica por cliente y proceso contable, la consolida en bloques que el colaborador concilia a diario y que el coordinador aprueba cada semana. Con las horas aprobadas calcula el costo de atender a cada cliente y lo compara con su iguala mensual.

**Objetivos de negocio:**

- OB-1. Conocer el costo y el margen por cliente y por servicio cada mes.
- OB-2. Eliminar la captura manual de horas desde cero (hoy en LemonSuite).
- OB-3. Planear la carga de trabajo por persona y nivel frente a los vencimientos fiscales.
- OB-4. Contar con evidencia del trabajo realizado para justificar honorarios.

**Fuera de alcance de esta versión:** captura dentro del servidor de Escritorio Remoto, agente propio para macOS distinto de ActivityWatch, integración real con el sistema del proveedor externo, IA local, migración de datos de LemonSuite y facturación CFDI.

### 1.3 Glosario

| Término | Definición |
| --- | --- |
| Evento | Registro crudo de la ventana activa en la PC: aplicación, título, URL, inicio, fin, origen |
| Bloque | Agrupación de eventos de un usuario con el mismo cliente, proceso y periodo, con duración consolidada |
| Orden | Unidad de trabajo planeable: cliente + servicio + periodo fiscal (p. ej. Nómina 2ª quincena nov. 2026 – Cliente X) |
| Obligación | Compromiso recurrente de un cliente con periodicidad y día de vencimiento (p. ej. declaración mensual el día 17) |
| Iguala | Honorario mensual fijo que paga un cliente |
| Conciliación | Revisión diaria en que el colaborador confirma, corrige o descarta los bloques sugeridos |
| Aprobación | Validación semanal del coordinador sobre las horas conciliadas de su equipo |
| Englobe | Consolidación de eventos en bloques según reglas de agrupación y cambio de contexto |
| Trabajo en servidor | Tiempo en que la ventana activa es la conexión de Escritorio Remoto; cuenta, pero sin detalle |
| Nivel | Uno de los 6 niveles de contador; define el costo por hora |
| Retrabajo | Tiempo invertido en rehacer trabajo ya hecho, con una causa registrada |
| AW | ActivityWatch, rastreador de actividad de código abierto que se usa como sensor |
| LFPDPPP | Ley Federal de Protección de Datos Personales en Posesión de los Particulares (2025) |

### 1.4 Referencias

- ISO/IEC/IEEE 29148:2018, *Requirements engineering* (estructura de este documento).
- UML 2.5.1, OMG (notación de los diagramas).
- Especificación Funcional – Módulo Time Tracker y notas de reunión con los contadores (archivos del proyecto).
- [Propuesta de solución](https://claude.ai/artifact/DNUhLhCsYoNM6bVLxsdbjo), [análisis de proyectos previos](https://claude.ai/artifact/Qrvfdmg11r2UVE7xANcgZL) y [plan del hackatón](https://claude.ai/artifact/734e712avWGmRHPs4TMpTd).

### 1.5 Convenciones

- Identificadores: **RF** requerimiento funcional, **RNF** no funcional, **RN** regla de negocio, **CU** caso de uso, **IE** interfaz externa.
- "El sistema **debe**" indica obligatorio; "**debería**", deseable.
- Prioridad MoSCoW: **M** debe (Must), **S** debería (Should), **C** podría (Could), **W** no en esta versión (Won't).
- Cada requerimiento es único, verificable y tiene un criterio de aceptación y un origen.

## 2. Descripción general

### 2.1 Perspectiva del producto

El STC es un sistema nuevo y autónomo que sustituirá a LemonSuite/Lia Memory. Reutiliza la base de SISCONINT (Flask, PostgreSQL, React) e ideas de Contability\_Project. El diagrama de contexto muestra sus fronteras.

```mermaid
flowchart LR
    CON([Contador]) -- concilia su día --> STC
    COO([Coordinador]) -- planea y aprueba --> STC
    ADM([Administradora]) -- configura y consulta costeo --> STC
    AW[[ActivityWatch en la PC]] -- eventos de ventana e inactividad --> STC
    STC["Sistema de Time Tracker y Costeo"]
    PROV[[Sistema del proveedor externo / mock]] -- clientes y colaboradores --> STC
    STC -- horas aprobadas CSV/API --> PROV
    GCAL[[Google Calendar]] -. eventos, fase futura .-> STC
```

### 2.2 Funciones del producto

1. Captura automática de actividad en la PC (ventana, URL, inactividad, Escritorio Remoto).
2. Clasificación por cliente y proceso mediante reglas y aprendizaje.
3. Consolidación en bloques y conciliación diaria por el colaborador.
4. Aprobación semanal por el coordinador.
5. Planeación: obligaciones recurrentes, órdenes del periodo, agenda y carga por persona.
6. Costeo: costo por hora por nivel, margen por cliente contra iguala, planeado contra real, reportes.
7. Administración: catálogos, usuarios, roles, reglas, privacidad y auditoría.

### 2.3 Actores y clases de usuario

| Actor | Tipo | Descripción | Permisos clave |
| --- | --- | --- | --- |
| Contador | Humano, primario | Colaborador de nivel 1 a 6; ejecuta el trabajo contable; 10 a 20 simultáneos | Ve y concilia solo sus bloques; registra actividad manual |
| Coordinador | Humano, primario | Asigna órdenes y aprueba horas de su equipo | Ve todo su equipo; aprueba, cierra semana, otorga permisos fuera de plazo |
| Administradora (dueña) | Humano, primario | Dueña del despacho; define tarifas, igualas y reglas | Acceso total, incluidos costos y márgenes |
| ActivityWatch + conector | Sistema, secundario | Sensor en la PC que envía eventos | Solo escribe eventos de su usuario |
| Proveedor externo (mock) | Sistema, secundario | Fuente de catálogos y destino de horas aprobadas | Lectura/escritura vía API |
| Reloj del sistema | Sistema, secundario | Dispara tareas programadas (generar órdenes, recordatorios, cierre) | No aplica |

### 2.4 Entorno operativo

- PCs de colaboradores: Windows 10 u 11 (obligatorio); macOS se usa rara vez y queda fuera de la demo.
- Servidor de la aplicación: Windows con Waitress o Docker; PostgreSQL 15 o superior; red local del despacho.
- Navegadores soportados: Brave (prioritario), Chrome y Edge en sus dos últimas versiones; todos son basados en Chromium.

### 2.5 Restricciones

- R-1. Costo de licencias cero: solo software libre o gratuito.
- R-2. Operación en red local; ninguna función esencial depende de internet.
- R-3. No se toman capturas de pantalla ni se registran teclas (especificación funcional, sec. 2.2).
- R-4. Cumplimiento de la LFPDPPP para datos de colaboradores y de clientes.
- R-5. Sin acceso al servidor real ni a la API real del proveedor durante el hackatón: se usan datos simulados.
- R-6. Reutilizar código de SISCONINT y Contability\_Project solo con autorización de sus autores.

### 2.6 Supuestos y dependencias

- S-1. El despacho cobra una iguala mensual por cliente (TBD-3).
- S-2. Los nombres de archivo, títulos de ventana o URLs contienen suficiente información para identificar al cliente en la mayoría de los casos.
- S-3. ActivityWatch expone su API REST local en cada PC.
- S-4. Los costos por hora por nivel son datos de prueba hasta que el despacho los proporcione.
- D-1. El tiempo dentro del Escritorio Remoto solo se conoce como "Trabajo en servidor" (decisión del equipo: captura en la PC).

## 3. Requerimientos funcionales

Origen: **EF** especificación funcional (sección), **NR** notas de reunión, **JU** respuestas de Juan del 3 dic. 2026, **PP** proyectos previos, **AN** análisis de la solución.

### 3.1 Captura (CAP)

| ID | Requerimiento | Prior. | Criterio de aceptación | Origen |
| --- | --- | --- | --- | --- |
| RF-CAP-01 | El conector debe leer de ActivityWatch la aplicación, el título de ventana, la URL (si hay extensión), inicio y fin de cada evento | M | Una hora de uso genera eventos con esos 5 campos en la API | EF 2.1, JU |
| RF-CAP-02 | El conector debe identificar al usuario del sistema y la PC de origen en cada envío | M | Cada evento guardado tiene usuario y equipo | EF 2 |
| RF-CAP-03 | El conector debe marcar como "Trabajo en servidor" el tiempo con la conexión de Escritorio Remoto en primer plano | M | 10 min en Escritorio Remoto aparecen como un evento de ese tipo | JU, AN |
| RF-CAP-04 | El conector debe guardar los eventos en una cola local cifrada si la API no responde y reenviarlos al reconectar, sin duplicados | M | Con la red cortada 30 min, el día llega completo y sin repetidos | EF 2.2 |
| RF-CAP-05 | El conector debe descartar antes de enviar los eventos de aplicaciones o dominios en la lista de exclusiones | M | Un sitio excluido nunca aparece en la base | PP, AN |
| RF-CAP-06 | El usuario debe poder activar una pausa privada desde la bandeja del sistema | S | Durante la pausa no se envían eventos | AN |
| RF-CAP-07 | El sistema debe registrar los periodos de inactividad de 5 min o más (configurable de 3 a 10) | M | Una ausencia de 6 min genera un periodo inactivo | EF 5.1 |

### 3.2 Clasificación y englobe (CLA)

| ID | Requerimiento | Prior. | Criterio de aceptación | Origen |
| --- | --- | --- | --- | --- |
| RF-CLA-01 | El sistema debe asignar cliente a cada evento con reglas en orden: ruta o nombre de archivo, encabezado de software (empresa Aspel, RFC), alias, herencia temporal | M | Con el conjunto de prueba, al menos 90% de eventos queda clasificado | EF 3 |
| RF-CLA-02 | El sistema debe asignar proceso (nóminas, contabilidad, impuestos, facturación, comunicación, defensa fiscal, otros) por aplicación, URL y palabras clave | M | Las reglas de EF 3.1 producen el proceso esperado en el conjunto de prueba | EF 3.1, NR |
| RF-CLA-03 | El sistema debe heredar el cliente a eventos de comunicación de 1 a 5 min junto a trabajo de un cliente identificado | S | WhatsApp de 3 min entre dos bloques del cliente A se asigna a A | EF 3 nivel 4 |
| RF-CLA-04 | El sistema debe proponer para "Trabajo en servidor" la orden planeada del usuario en ese horario | M | Con una orden de nómina en agenda, el bloque llega prellenado con ella | AN |
| RF-CLA-05 | El sistema debe consolidar eventos con la llave usuario + fecha + cliente + proceso + periodo en un bloque, sumando solo tiempo activo | M | Los casos A y B de EF 4.2 producen exactamente los bloques esperados | EF 4 |
| RF-CLA-06 | El sistema debe conservar la línea de tiempo detallada de cada bloque (herramientas y archivos) | M | Al expandir un bloque se ven sus eventos | EF 6.1, NR |
| RF-CLA-07 | Al reasignar un bloque, el sistema debería ofrecer guardar una regla nueva y aplicarla en adelante | S | El mismo archivo, al día siguiente, llega con el cliente corregido | EF 7 etapa 2 |

### 3.3 Conciliación (CON)

| ID | Requerimiento | Prior. | Criterio de aceptación | Origen |
| --- | --- | --- | --- | --- |
| RF-CON-01 | El sistema debe mostrar al contador su bandeja del día con cliente, proceso, orden, herramientas, tiempo y origen (automático, ajustado, manual) | M | Un día típico se presenta en 8 a 15 bloques | EF 6.1 |
| RF-CON-02 | El contador debe poder confirmar uno, varios o todos los bloques del día | M | Los bloques pasan a estado Confirmado | EF 6.2 |
| RF-CON-03 | El contador debe poder reasignar, dividir, fusionar y descartar bloques | M | Cada acción conserva la suma de tiempo (salvo descartar) y queda en bitácora | EF 6.2 |
| RF-CON-04 | El contador debe resolver cada periodo inactivo: descartar, mantener en la actividad anterior o reasignar a llamada o reunión | M | Un periodo resuelto se suma, se descarta o crea un bloque nuevo | EF 5.1 |
| RF-CON-05 | El contador debe poder crear una actividad manual con cliente, proceso, fecha, duración y nota, y editar la duración de un bloque con motivo | M | El bloque queda con origen Manual o Ajustado | EF 5.2 |
| RF-CON-06 | El contador debería poder marcar un bloque como retrabajo con su causa | S | El reporte de retrabajo lo incluye con la causa | NR, AN |
| RF-CON-07 | El sistema debe recordar al contador los días sin conciliar | S | A las 18:00 recibe aviso si tiene bloques pendientes | AN |

### 3.4 Aprobación (APR)

| ID | Requerimiento | Prior. | Criterio de aceptación | Origen |
| --- | --- | --- | --- | --- |
| RF-APR-01 | El coordinador debe ver por semana las horas confirmadas de cada miembro de su equipo, con pendientes resaltados | M | La vista muestra horas por persona, cliente y estado | JU |
| RF-APR-02 | El coordinador debe poder aprobar o devolver con comentario los bloques de una persona y semana | M | Aprobados pasan a Aprobado; devueltos vuelven a la bandeja con el comentario | JU |
| RF-APR-03 | El sistema debe bloquear la edición de semanas aprobadas; los cambios posteriores requieren solicitud aprobada o permiso fuera de plazo | M | Editar una semana cerrada sin permiso se rechaza | PP |
| RF-APR-04 | Solo las horas aprobadas cuentan para costeo | M | Un bloque confirmado no aprobado no aparece en el margen | JU |

### 3.5 Planeación (PLA)

| ID | Requerimiento | Prior. | Criterio de aceptación | Origen |
| --- | --- | --- | --- | --- |
| RF-PLA-01 | La administradora debe poder registrar obligaciones recurrentes por cliente: servicio, periodicidad, día de vencimiento, responsable | M | Una obligación mensual se guarda sin duplicarse | PP |
| RF-PLA-02 | El sistema debe generar las órdenes de cada periodo a partir de las obligaciones, con horas estándar | M | Al abrir diciembre se crean las órdenes de todos los clientes activos | AN |
| RF-PLA-03 | El coordinador debe poder asignar y reasignar órdenes y tareas a colaboradores respetando su nivel | M | No se puede asignar a nivel 1 una orden que requiere nivel 3 | NR |
| RF-PLA-04 | El sistema debe mostrar una agenda (mes, semana, día) con semáforo de vencimientos configurable | M | Una orden a 2 días de vencer se muestra en rojo con la configuración por defecto | PP |
| RF-PLA-05 | El sistema debe mostrar la carga semanal por persona: horas planeadas contra disponibles | M | Una persona con más de 40 h planeadas aparece sobrecargada | AN |
| RF-PLA-06 | El sistema podría importar eventos de Google Calendar como bloques sugeridos | C | Una cita del calendario aparece en la bandeja | NR |

### 3.6 Costeo y reportes (COS)

| ID | Requerimiento | Prior. | Criterio de aceptación | Origen |
| --- | --- | --- | --- | --- |
| RF-COS-01 | El sistema debe calcular el costo de cada bloque aprobado con el costo por hora del nivel vigente del colaborador en esa fecha, congelado | M | Un ascenso posterior no cambia costos ya calculados | PP |
| RF-COS-02 | El sistema debe calcular el margen mensual por cliente: iguala + extras cobrados − costo de horas aprobadas | M | Con datos de prueba, el margen coincide con el cálculo manual | AN, JU |
| RF-COS-03 | El sistema debe mostrar planeado contra real por orden, persona, servicio y cliente | M | Una orden que excede su estándar se marca con su desviación | AN |
| RF-COS-04 | El sistema debe advertir horas sin costo o clientes sin iguala en los reportes | M | El reporte lista los faltantes en lugar de ocultarlos | PP |
| RF-COS-05 | El sistema debería generar un reporte PDF de evidencia por cliente y mes | S | El PDF lista fechas, procesos y horas aprobadas | NR |
| RF-COS-06 | El sistema debería exportar reportes a Excel y CSV | S | El archivo abre en Excel con los mismos totales | PP |

### 3.7 Administración y seguridad (ADM)

| ID | Requerimiento | Prior. | Criterio de aceptación | Origen |
| --- | --- | --- | --- | --- |
| RF-ADM-01 | El sistema debe autenticar usuarios y aplicar los roles Contador, Coordinador y Administradora | M | Cada rol ve solo su alcance (matriz de permisos) | NR, PP |
| RF-ADM-02 | La administradora debe gestionar clientes con RFC, alias, rutas, número de empresa en Aspel, iguala y estado | M | Un alias nuevo se usa en la siguiente clasificación | EF 3 |
| RF-ADM-03 | La administradora debe gestionar colaboradores con nivel (1 a 6) y costo por hora por nivel con vigencias que no se traslapan | M | Dos vigencias traslapadas se rechazan | NR, PP |
| RF-ADM-04 | La administradora debe gestionar el catálogo de procesos y reglas de clasificación desde la web | M | Una regla nueva se aplica sin reiniciar el sistema | AN |
| RF-ADM-05 | La administradora debe gestionar la lista de exclusiones y el umbral de inactividad | M | Los conectores aplican el cambio en menos de 15 min | EF 5.1, AN |
| RF-ADM-06 | El sistema debe registrar en bitácora toda creación, edición o borrado de bloques, tarifas, igualas y permisos | M | La bitácora muestra quién, cuándo, qué y valor anterior | PP |
| RF-ADM-07 | El sistema debe importar clientes y colaboradores desde la API del proveedor (mock) y exportar horas aprobadas | M | La importación crea o actualiza sin duplicar por RFC | JU |

### 3.8 Requerimientos agregados en v0.2

Salen del análisis de funcionalidades e historias de usuario de Amaury (3 dic. 2026, origen **AM**), que precisa varios criterios de aceptación de la especificación.

| ID | Requerimiento | Prior. | Criterio de aceptación | Origen |
| --- | --- | --- | --- | --- |
| RF-CAP-08 | Al iniciar sesión, el conector debe registrar el equipo (nombre, sistema operativo, versión, última sincronización); con credenciales inválidas o usuario inactivo no captura nada | M | Un usuario inactivo no genera eventos; el equipo aparece en la ficha del colaborador | AM HU-01 |
| RF-CAP-09 | El sistema debería capturar la ruta completa del archivo activo cuando el sistema operativo la exponga | S | Un Excel abierto desde una carpeta de cliente guarda su ruta (TBD-11) | EF 2.1, AM HU-02 |
| RF-CAP-10 | El conector debería avisar al volver de la inactividad con las 3 opciones; si el aviso se ignora, el periodo queda pendiente en la bandeja | S | Tras 6 min inactivo aparece el aviso; si se cierra, la bandeja muestra el periodo | EF 5.1, AM HU-16 |
| RF-CLA-08 | Cada evento debe guardar su nivel de detección (1 ruta, 2 encabezado, 3 alias, 4 herencia, regla aprendida, manual) | M | El detalle del bloque muestra por qué se clasificó así | AM HU-09 a 12 |
| RF-CON-08 | Al ajustar la duración de un bloque, el sistema debe exigir motivo y conservar el tiempo medido original | M | El detalle muestra medido 0:40 y ajustado 1:00 con su motivo | EF 5.2, AM HU-18 |
| RF-CON-09 | Si una reasignación deja un bloque con la misma llave que otro, el sistema debería ofrecer fusionarlos | S | Aparece la opción de fusionar al guardar | AM HU-21 |
| RF-CON-10 | Fusionar requiere dos o más bloques; dividir requiere una fracción menor al total | M | Las acciones se deshabilitan o rechazan fuera de esas condiciones | AM HU-22, 23 |
| RF-ADM-08 | Una ruta raíz no puede pertenecer a dos clientes; al intentarlo se indica a cuál pertenece | M | El segundo registro se rechaza con el nombre del cliente dueño | AM HU-05 |
| RF-ADM-09 | Al guardar un alias ya usado por otro cliente, el sistema debe advertir la ambigüedad antes de confirmar | M | Aparece la advertencia con el otro cliente | AM HU-06 |
| RF-ADM-10 | Parámetros: umbral de inactividad 3 a 10 min (5 por defecto) y ventana de herencia 1 a 5 min; fuera de rango se rechaza; los conectores aplican el cambio en su siguiente sincronización | M | Un valor de 12 min se rechaza indicando el rango | EF 5.1, AM HU-08 |
| RF-ADM-11 | La administradora debería poder consultar, desactivar o eliminar reglas aprendidas | S | Una regla desactivada deja de aplicarse | AM HU-25 |

### 3.9 Requerimientos agregados en v0.3

Salen de las respuestas de Juan del 3 de diciembre (origen **JU3**) y del análisis del anexo A. Sus criterios de aceptación detallados se definirán en la siguiente versión.

| ID | Requerimiento | Prior. | Origen |
| --- | --- | --- | --- |
| RF-INA-01 | Al volver de una inactividad igual o mayor al umbral, el colaborador debe registrar el motivo de un catálogo: comida o descanso, salida con cliente, trámite en SAT, IMSS o Finanzas, llamada, junta, personal, otro | M | JU3 |
| RF-INA-02 | Si el motivo es una salida del despacho, el colaborador debe adjuntar una foto o evidencia (imagen o PDF), desde la PC o desde el celular mediante un enlace o código QR a la web | M | JU3 |
| RF-INA-03 | Las evidencias se guardan en el servidor del despacho (máx. 10 MB por archivo; JPG, PNG, HEIC o PDF) y solo las ven el colaborador, su coordinador y la administradora; no se guarda ubicación sin consentimiento expreso | M | JU3, LFPDPPP |
| RF-INA-04 | El colaborador debe poder registrar y ajustar al final de la jornada sus actividades fuera de pantalla, hasta el cierre del día | M | JU3 |
| RF-INA-05 | El coordinador debe ver motivos y evidencias al aprobar la semana; una inactividad sin motivo impide confirmar el día | M | JU3 |
| RF-CAP-11 | La extensión del navegador debe funcionar en Brave; si no reporta la URL, se clasifica con el título de la ventana | M | JU3 |
| RF-PLA-07 | Planeación mixta: cada contador tiene una cartera fija de clientes y es responsable por defecto de sus órdenes; el coordinador puede asignar, reasignar y crear tareas ad hoc (reuniones, clientes internos) | M | JU3, NR |
| RF-PLA-08 | Plantillas de obligaciones por tipo de contribuyente (persona moral, persona física con actividad empresarial, RESICO, patrón con nómina) que se asignan al cliente en bloque, con fechas de vencimiento configurables | M | JU3, anexo A.2 |
| RF-COB-01 | Por cliente: paquete contratado, indicadores de volumen (trabajadores en nómina, CFDI al mes, régimen, número de obligaciones), iguala vigente y fecha de ajuste anual | M | JU3, anexo A.1 |
| RF-COB-02 | Servicios extraordinarios: órdenes cobrables fuera del paquete (incluido el retrabajo atribuible al cliente) con tarifa por hora del nivel o precio fijo; reporte mensual de extras por cobrar | M | Anexo A.1 |
| RF-COB-03 | Precio sugerido de la iguala = costo estándar mensual del paquete × (1 + margen objetivo), comparado con la iguala vigente | S | Anexo A.1 |
| RF-COB-04 | Exportar el resumen mensual por cliente (iguala + extras) con los datos para emitir el CFDI; el sistema no timbra | S | Anexo A.1 |

## 4. Casos de uso

### 4.1 Diagrama de casos de uso

```mermaid
flowchart LR
    CON["👤 Contador"]
    COO["👤 Coordinador"]
    ADM["👤 Administradora"]
    subgraph STC["Sistema de Time Tracker y Costeo"]
        CU01(["CU-01 Capturar actividad"])
        CU02(["CU-02 Clasificar y consolidar eventos"])
        CU03(["CU-03 Conciliar el día"])
        CU04(["CU-04 Resolver inactividad"])
        CU05(["CU-05 Registrar actividad manual"])
        CU06(["CU-06 Corregir fuera de plazo"])
        CU07(["CU-07 Aprobar semana del equipo"])
        CU08(["CU-08 Planear y asignar órdenes"])
        CU09(["CU-09 Generar órdenes del periodo"])
        CU10(["CU-10 Consultar costeo y margen"])
        CU11(["CU-11 Generar reporte de evidencia"])
        CU12(["CU-12 Administrar catálogos y reglas"])
        CU13(["CU-13 Sincronizar con proveedor"])
    end
    AW["⚙️ ActivityWatch + conector"]
    REL["⚙️ Reloj del sistema"]
    PRO["⚙️ Proveedor (mock)"]
    CON --- CU03
    CON --- CU05
    CON --- CU06
    COO --- CU06
    COO --- CU07
    COO --- CU08
    COO --- CU10
    ADM --- CU10
    ADM --- CU11
    ADM --- CU12
    ADM --- CU13
    CU01 --- AW
    CU02 --- REL
    CU09 --- REL
    CU13 --- PRO
    CU04 -. "«extend»" .-> CU03
```

Los actores primarios están a la izquierda y los sistemas secundarios a la derecha. CU-03 y CU-07 son el núcleo del sistema: sin conciliación diaria y aprobación semanal no hay dato confiable para el costeo.

### 4.2 Resumen de casos de uso

| CU | Nombre | Actor principal | RF relacionados | Prior. |
| --- | --- | --- | --- | --- |
| CU-01 | Capturar actividad | ActivityWatch + conector | RF-CAP-01 a 07 | M |
| CU-02 | Clasificar y consolidar eventos | Reloj del sistema | RF-CLA-01 a 07 | M |
| CU-03 | Conciliar el día | Contador | RF-CON-01 a 03, 07 | M |
| CU-04 | Resolver inactividad | Contador (extiende CU-03) | RF-CON-04 | M |
| CU-05 | Registrar actividad manual | Contador | RF-CON-05, 06 | M |
| CU-06 | Corregir fuera de plazo | Contador, Coordinador | RF-APR-03 | S |
| CU-07 | Aprobar semana del equipo | Coordinador | RF-APR-01 a 04 | M |
| CU-08 | Planear y asignar órdenes | Coordinador | RF-PLA-03 a 05 | M |
| CU-09 | Generar órdenes del periodo | Reloj del sistema | RF-PLA-01, 02 | M |
| CU-10 | Consultar costeo y margen | Administradora, Coordinador | RF-COS-01 a 04 | M |
| CU-11 | Generar reporte de evidencia | Administradora | RF-COS-05, 06 | S |
| CU-12 | Administrar catálogos y reglas | Administradora | RF-ADM-01 a 06 | M |
| CU-13 | Sincronizar con proveedor | Proveedor (mock) | RF-ADM-07 | M |

### 4.3 Especificación de casos de uso principales

**CU-01 Capturar actividad**

| Elemento | Descripción |
| --- | --- |
| Actor principal | ActivityWatch + conector |
| Precondiciones | AW y el conector instalados y autenticados con el usuario; lista de exclusiones descargada |
| Disparador | Cambio de ventana activa o fin de un intervalo de inactividad |
| Flujo principal | 1. AW registra aplicación, título, URL e intervalo. 2. Cada 60 s el conector lee los eventos nuevos de la API local de AW. 3. Descarta los excluidos. 4. Marca los de Escritorio Remoto como "Trabajo en servidor". 5. Envía el lote a la API con usuario y equipo. 6. La API responde con el último evento recibido y el conector avanza su cursor |
| Flujos alternos | 5a. La API no responde: el lote se guarda en la cola local cifrada y se reintenta con espera creciente. 2a. Pausa privada activa: no se lee ni envía nada |
| Postcondiciones | Los eventos quedan en la base con estado Sin clasificar |
| Reglas | RN-01, RN-08 |

**CU-03 Conciliar el día**

| Elemento | Descripción |
| --- | --- |
| Actor principal | Contador |
| Precondiciones | Sesión iniciada; bloques del día generados por CU-02 |
| Disparador | El contador abre su bandeja (o recibe el recordatorio diario) |
| Flujo principal | 1. El sistema muestra los bloques del día con cliente, proceso, orden, herramientas, tiempo y origen; los no clasificados en ámbar. 2. El contador revisa cada bloque. 3. Corrige cliente, proceso u orden donde haga falta. 4. Selecciona "Confirmar todo el día". 5. El sistema valida que no haya bloques Sin clasificar ni inactividad pendiente. 6. Los bloques pasan a Confirmado y se registra en bitácora |
| Flujos alternos | 3a. Divide un bloque y asigna parte del tiempo a otro cliente. 3b. Fusiona dos bloques del mismo trámite. 3c. Descarta un bloque personal. 3d. Al reasignar, acepta guardar la regla (RF-CLA-07). 5a. Hay inactividad pendiente: se ejecuta CU-04. 5b. Hay bloques Sin clasificar: el sistema impide confirmar y los señala |
| Postcondiciones | Todos los bloques del día están Confirmados o Descartados |
| Reglas | RN-02, RN-03, RN-04 |

**CU-07 Aprobar semana del equipo**

| Elemento | Descripción |
| --- | --- |
| Actor principal | Coordinador |
| Precondiciones | Semana terminada; bloques confirmados por los contadores |
| Disparador | Lunes siguiente o cuando el coordinador lo decida |
| Flujo principal | 1. El sistema muestra por persona las horas confirmadas, días sin conciliar y desviaciones contra lo planeado. 2. El coordinador revisa el detalle de una persona. 3. Aprueba sus bloques de la semana. 4. El sistema congela nivel y costo en cada bloque, cambia el estado a Aprobado y cierra la semana para esa persona |
| Flujos alternos | 3a. Devuelve uno o varios bloques con comentario: vuelven a Pendiente en la bandeja del contador y se notifica. 1a. Hay días sin conciliar: el sistema no permite aprobar esa persona y lo indica |
| Postcondiciones | Horas aprobadas disponibles para costeo; semana bloqueada para edición |
| Reglas | RN-05, RN-06, RN-07 |

**CU-09 Generar órdenes del periodo**

| Elemento | Descripción |
| --- | --- |
| Actor principal | Reloj del sistema |
| Precondiciones | Obligaciones recurrentes activas por cliente |
| Disparador | Inicio de un periodo (diario a las 00:05 se revisan los periodos que abren) |
| Flujo principal | 1. El sistema obtiene las obligaciones cuyo periodo abre hoy. 2. Por cada una crea una orden con cliente, servicio, periodo, fecha de vencimiento, responsable y horas estándar. 3. Notifica al coordinador las órdenes nuevas |
| Flujos alternos | 2a. La orden ya existe: no se duplica. 2b. No hay histórico de horas: usa la estimación capturada por el coordinador |
| Postcondiciones | Órdenes del periodo visibles en agenda y en la carga semanal |
| Reglas | RN-09, RN-10 |

## 5. Requerimientos no funcionales, reglas de negocio e interfaces

### 5.1 Requerimientos no funcionales

Clasificados según ISO/IEC 25010. Cada uno tiene una métrica verificable.

| ID | Atributo | Requerimiento | Métrica de aceptación | Prior. |
| --- | --- | --- | --- | --- |
| RNF-01 | Rendimiento | La bandeja del día debe cargar rápido con 20 usuarios simultáneos | p95 menor a 2 s en la red local | M |
| RNF-02 | Rendimiento | La clasificación y el englobe deben procesar los eventos recibidos con poca demora | Un evento aparece en la bandeja en menos de 5 min | M |
| RNF-03 | Eficiencia | El conector debe consumir pocos recursos en la PC | Menos de 100 MB de RAM y 2% de CPU promedio en 8 h | M |
| RNF-04 | Fiabilidad | El conector debe operar todo el día sin reinicio manual | 5 días continuos sin intervención; reinicio automático si falla | M |
| RNF-05 | Fiabilidad | No se pierden eventos por cortes de red | 0 eventos perdidos con cortes de hasta 8 h | M |
| RNF-06 | Disponibilidad | La aplicación web debe estar disponible en horario laboral | 99% de lunes a sábado de 8:00 a 20:00 | S |
| RNF-07 | Seguridad | Contraseñas con hash argon2id; sesiones con JWT en cookie httpOnly y protección CSRF | Revisión de código y prueba de penetración básica | M |
| RNF-08 | Seguridad | Autorización validada en el servidor para cada operación | Pruebas automatizadas por rol: 0 accesos indebidos | M |
| RNF-09 | Seguridad | Comunicación conector-API cifrada con TLS y token por equipo | Tráfico sin texto plano en captura de red | M |
| RNF-10 | Privacidad | Minimización: eventos crudos se borran a los 90 días; bloques aprobados se conservan | Tarea programada verificada en pruebas | M |
| RNF-11 | Privacidad | Aviso de privacidad y consentimiento del colaborador antes de activar la captura | El conector no envía datos sin consentimiento registrado | M |
| RNF-12 | Usabilidad | Conciliar un día debe ser rápido | Mediana menor a 5 min en prueba con 3 contadores | M |
| RNF-13 | Usabilidad | Interfaz en español de México, horas en formato HH:MM, zona America/Mexico\_City | Revisión de pantallas | M |
| RNF-14 | Mantenibilidad | Código en capas (rutas, servicios, repositorios) y pruebas automatizadas | Cobertura de al menos 70% en servicios de clasificación, englobe y costeo | S |
| RNF-15 | Portabilidad | El servidor debe instalarse en Windows con un script o con Docker | Instalación limpia en menos de 30 min siguiendo el manual | M |
| RNF-16 | Escalabilidad | Soportar crecimiento del despacho | 50 usuarios y 500 clientes sin degradar RNF-01 | C |

### 5.2 Reglas de negocio

| ID | Regla |
| --- | --- |
| RN-01 | No se capturan pantallas ni pulsaciones de teclado; solo metadatos de ventanas y URLs |
| RN-02 | Un bloque pertenece a un solo cliente, un solo proceso y un solo periodo fiscal |
| RN-03 | La duración de un bloque es la suma del tiempo activo de sus eventos; los huecos no cuentan, salvo inactividad resuelta como "mantener" |
| RN-04 | Un día no puede sumar más de 24 h por persona ni registrarse en fechas futuras |
| RN-05 | Solo los bloques Aprobados cuentan para costeo y reportes de rentabilidad |
| RN-06 | El costo de un bloque = horas × costo por hora del nivel vigente del colaborador en la fecha del bloque; se congela al aprobar |
| RN-07 | Una semana aprobada solo se modifica con permiso fuera de plazo (vigencia 48 h) o solicitud aprobada por el coordinador |
| RN-08 | Un dominio o aplicación en lista de exclusiones nunca se envía al servidor |
| RN-09 | No puede existir más de una orden para el mismo cliente, servicio y periodo |
| RN-10 | Horas estándar de una orden = mediana de las órdenes aprobadas del mismo servicio y tamaño de cliente en los últimos 6 periodos; sin histórico, la estimación del coordinador |
| RN-11 | Una orden solo se asigna a colaboradores con nivel igual o mayor al requerido |
| RN-12 | Margen mensual de un cliente = iguala + extras cobrados − suma del costo de bloques aprobados del mes |
| RN-13 | Contador: ve solo sus datos. Coordinador: ve su equipo. Administradora: ve todo, incluidos costos e igualas |

**Reglas agregadas en v0.2:**

| ID | Regla |
| --- | --- |
| RN-14 | Precedencia de clasificación: ruta (1) > encabezado de software o portal (2) > regla aprendida > alias (3) > herencia temporal (4). Una regla aprendida nunca contradice una ruta |
| RN-15 | Si un título coincide con alias de dos o más clientes, el evento queda Sin clasificar; el sistema no adivina |
| RN-16 | La herencia temporal solo aplica a eventos de comunicación que no excedan la ventana de herencia; si antes y después hay clientes distintos, hereda del evento inmediato anterior |
| RN-17 | Ajustar la duración de un bloque exige motivo; el origen pasa a Ajustado |
| RN-18 | Descartar pide confirmación y el colaborador no puede deshacerlo; queda en bitácora y fuera de todo reporte |

**Reglas agregadas en v0.3:**

| ID | Regla |
| --- | --- |
| RN-19 | Toda inactividad igual o mayor al umbral requiere motivo antes de confirmar el día |
| RN-20 | Una salida del despacho requiere evidencia adjunta; sin evidencia queda marcada para revisión del coordinador |
| RN-21 | El retrabajo causado por el cliente (p. ej. incidencias de nómina entregadas fuera del plazo del contrato) se registra como extra cobrable si el contrato lo prevé |
| RN-22 | La iguala se revisa una vez al año con base en el INPC y en el cambio de los indicadores de volumen del cliente |
| RN-23 | La clasificación no depende de Aspel: el nivel 2 usa RFC o razón social visibles en cualquier título de ventana o portal |

### 5.3 Interfaces externas

| ID | Interfaz | Tipo | Descripción |
| --- | --- | --- | --- |
| IE-01 | API local de ActivityWatch | Software | REST en localhost de cada PC; el conector consulta los buckets de ventana, inactividad y navegador |
| IE-02 | API de ingesta del STC | Software / comunicación | `POST /api/v1/eventos` por lotes JSON con token por equipo sobre HTTPS; idempotente por identificador de evento |
| IE-03 | API del proveedor (mock) | Software | `GET /clientes`, `GET /colaboradores`, `POST /horas-aprobadas`; contrato JSON versionado; la URL real se configura después |
| IE-04 | Google Calendar API | Software (fase futura) | Lectura de eventos del calendario del usuario con OAuth y permiso de solo lectura |
| IE-05 | Interfaz de usuario web | Usuario | Aplicación React adaptable a escritorio y celular; pantallas: bandeja, aprobación, agenda, carga, costeo, catálogos, bitácora |
| IE-06 | Bandeja del sistema en la PC | Usuario | Ícono del conector con estado (capturando, en pausa, sin conexión) y botón de pausa privada |
| IE-07 | Exportación | Archivo | PDF de evidencia por cliente; Excel y CSV de reportes |

## 6. Modelo de dominio

### 6.1 Diagrama de clases (dominio)

El centro del modelo es el **Bloque**: une la actividad capturada (eventos) con el trabajo planeado (orden) y con el costo (nivel congelado). La **Orden** une al cliente, su obligación recurrente y el periodo.

**Separación de datos (v0.2).** Las tablas propias del tracker (eventos, bloques, reglas, inactividad, parámetros, aprobaciones) viven en un esquema propio `tracker`. Colaboradores, roles y clientes forman el catálogo maestro: en el hackatón se cargan desde el mock del proveedor; en producción se sincronizan por API con el sistema principal. Así, si más adelante se integra con la base del sistema principal, el tracker solo apunta con llaves foráneas a usuarios y clientes, sin modificar tablas existentes. El conector siempre envía datos por API y nunca se conecta directo a la base.

```mermaid
classDiagram
    direction LR
    class Colaborador {
      +id
      +nombre
      +rol: Rol
      +nivel: 1..6
      +activo: bool
      +consentimientoCaptura: fecha
    }
    class CostoNivel {
      +nivel: 1..6
      +costoHora: decimal
      +vigenteDesde: fecha
      +vigenteHasta: fecha
    }
    class Equipo {
      +nombre
      +sistemaOperativo
      +versionConector
      +ultimaSincronizacion
      +tokenHash
    }
    class Cliente {
      +id
      +rfc
      +razonSocial
      +tipoPersona
      +tamanio
      +activo: bool
    }
    class AliasCliente {
      +tipo: ruta|alias|siglas|empresaAspel|rfc
      +valor
    }
    class Iguala {
      +monto: decimal
      +vigenteDesde: fecha
      +vigenteHasta: fecha
    }
    class Servicio {
      +clave
      +nombre
      +nivelMinimo: 1..6
    }
    class Obligacion {
      +periodicidad
      +diaVencimiento
      +fechaInicio
      +activa: bool
    }
    class Orden {
      +periodo
      +fechaVencimiento
      +horasEstandar
      +estado: EstadoOrden
    }
    class Evento {
      +aplicacion
      +titulo
      +ruta
      +url
      +inicio
      +fin
      +origen: pc|servidor
      +esTrabajoServidor: bool
      +nivelDeteccion
    }
    class PeriodoInactivo {
      +inicio
      +fin
      +resolucion: descartar|mantener|llamada
    }
    class Bloque {
      +fecha
      +minutosMedidos
      +minutos
      +origen: auto|ajustado|manual
      +motivoAjuste
      +estado: EstadoBloque
      +esRetrabajo: bool
      +causaRetrabajo
      +nivelCongelado
      +costoCongelado
    }
    class Regla {
      +tipo: ejecutable|url|palabraClave|patron
      +patron
      +aprendida: bool
      +activa: bool
    }
    class Exclusion {
      +tipo: app|dominio
      +valor
    }
    class ParametroTracker {
      +clave
      +valor
    }
    class SemanaAprobacion {
      +semana
      +estado
      +aprobadaEn
    }
    class PermisoFueraPlazo {
      +desde
      +hasta
      +venceEn
      +motivo
    }
    class Bitacora {
      +entidad
      +accion
      +valorAnterior
      +valorNuevo
      +fecha
    }
    Colaborador "1" --> "*" Equipo : usa
    Colaborador "*" --> "0..1" Colaborador : coordinadoPor
    Equipo "1" --> "*" Evento : envía
    Colaborador "1" --> "*" PeriodoInactivo
    Cliente "1" *-- "*" AliasCliente
    Cliente "1" *-- "*" Iguala
    Cliente "1" --> "*" Obligacion
    Servicio "1" --> "*" Obligacion
    Obligacion "1" --> "*" Orden : genera
    Colaborador "1" --> "*" Orden : responsable
    Bloque "*" --> "0..1" Orden
    Bloque "*" --> "0..1" Cliente
    Bloque "*" --> "0..1" Servicio : proceso
    Bloque "*" o-- "*" Evento : bloque_evento
    Colaborador "1" --> "*" Bloque
    Regla "*" --> "0..1" Cliente : asigna
    Regla "*" --> "0..1" Servicio : asigna
    Regla "*" --> "0..1" Colaborador : originadaPor
    Colaborador "1" --> "*" SemanaAprobacion
    SemanaAprobacion "1" --> "*" Bloque
    Colaborador "1" --> "*" PermisoFueraPlazo
    CostoNivel ..> Bloque : costea
```

### 6.2 Diccionario de datos (entidades principales)

| Entidad | Propósito | Atributos clave y restricciones |
| --- | --- | --- |
| Colaborador | Persona que usa el sistema | rol ∈ {Contador, Coordinador, Administradora}; nivel 1 a 6; consentimiento obligatorio para capturar (RNF-11) |
| CostoNivel | Costo por hora de cada nivel en el tiempo | Vigencias sin traslape por nivel (RF-ADM-03) |
| Equipo | PC donde corre el conector | Token único por equipo, guardado con hash |
| Cliente | Cliente del despacho | RFC único (12 o 13 caracteres); tamaño para horas estándar |
| AliasCliente | Pistas para clasificar | tipo + valor únicos; un alias no puede apuntar a dos clientes |
| Iguala | Honorario mensual | Vigencias sin traslape por cliente |
| Servicio | Proceso contable (nóminas, impuestos, etc.) | Clave única; nivel mínimo requerido (RN-11) |
| Obligacion | Compromiso recurrente | Única por cliente + servicio; periodicidad semanal a anual |
| Orden | Trabajo de un periodo | Única por cliente + servicio + periodo (RN-09) |
| Evento | Actividad cruda | Idempotente por identificador; retención 90 días (RNF-10) |
| PeriodoInactivo | Ausencia detectada | Debe resolverse antes de confirmar el día |
| Bloque | Unidad conciliable y costeable | Un cliente, un servicio, un periodo (RN-02); costo congelado al aprobar (RN-06) |
| Regla | Clasificación automática | Prioridad 1 ruta, 2 encabezado, 3 alias, 4 herencia temporal |
| SemanaAprobacion | Cierre semanal por persona | Una por colaborador y semana |
| Bitacora | Auditoría | Solo inserción; nadie la edita |

## 7. Modelos de comportamiento

### 7.1 Diagrama de actividad: del evento a la hora aprobada

Carriles por responsable. El ciclo muestra dónde interviene cada actor y dónde se detiene el flujo si falta un dato.

```mermaid
flowchart TB
    subgraph PC["PC del contador"]
        A1([Inicio de jornada]) --> A2[AW registra ventana e inactividad]
        A2 --> A3{"¿App o dominio excluido?"}
        A3 -- sí --> A2
        A3 -- no --> A4[Conector envía lote]
        A4 --> A5{"¿API disponible?"}
        A5 -- no --> A6[Guardar en cola local] --> A4
    end
    subgraph SRV["Servidor STC"]
        A5 -- sí --> B1[Guardar eventos]
        B1 --> B2[Clasificar: ruta, encabezado, alias, herencia]
        B2 --> B3[Englobar en bloques]
        B3 --> B4[Proponer orden para Trabajo en servidor]
    end
    subgraph CONT["Contador"]
        B4 --> C1[Abrir bandeja del día]
        C1 --> C2{"¿Inactividad pendiente?"}
        C2 -- sí --> C3[Descartar, mantener o reasignar] --> C4
        C2 -- no --> C4[Revisar y corregir bloques]
        C4 --> C5{"¿Quedan sin clasificar?"}
        C5 -- sí --> C4
        C5 -- no --> C6[Confirmar día]
    end
    subgraph COOR["Coordinador"]
        C6 --> D1[Revisar semana del equipo]
        D1 --> D2{"¿Correcto?"}
        D2 -- no --> D3[Devolver con comentario] --> C4
        D2 -- sí --> D4[Aprobar y congelar costo]
        D4 --> D5([Horas disponibles para costeo])
    end
```

### 7.2 Diagrama de secuencia: captura y envío de eventos (CU-01, CU-02)

```mermaid
sequenceDiagram
    autonumber
    participant AW as ActivityWatch
    participant CN as Conector
    participant Q as Cola local (SQLite)
    participant API as API STC
    participant MC as Motor de clasificación
    participant DB as PostgreSQL
    loop cada 60 s
        CN->>AW: GET eventos desde el último cursor
        AW-->>CN: eventos de ventana, navegador e inactividad
        CN->>CN: filtrar exclusiones y marcar Escritorio Remoto
        CN->>Q: encolar lote
        CN->>API: POST /api/v1/eventos (lote, token del equipo)
        alt API disponible
            API->>DB: insertar eventos (idempotente)
            API-->>CN: 202 Aceptado, último id
            CN->>Q: borrar lote enviado
        else sin respuesta
            CN->>CN: reintentar con espera creciente
        end
    end
    API->>MC: procesar eventos nuevos
    MC->>DB: leer reglas, alias y agenda
    MC->>DB: guardar bloques sugeridos
```

### 7.3 Diagrama de secuencia: conciliar y aprobar (CU-03, CU-07)

```mermaid
sequenceDiagram
    autonumber
    actor C as Contador
    actor K as Coordinador
    participant W as Web React
    participant API as API STC
    participant DB as PostgreSQL
    C->>W: abrir bandeja del día
    W->>API: GET /bloques?fecha=hoy
    API->>DB: consultar bloques e inactividad del usuario
    API-->>W: bloques sugeridos
    C->>W: reasignar bloque y guardar regla
    W->>API: PATCH /bloques/{id} + POST /reglas
    API->>DB: actualizar bloque, regla y bitácora
    C->>W: confirmar día
    W->>API: POST /dias/{fecha}/confirmar
    API->>API: validar: sin pendientes ni inactividad sin resolver
    API->>DB: bloques a Confirmado
    K->>W: revisar semana del equipo
    W->>API: GET /equipo/semanas/{semana}
    API-->>W: horas por persona y desviaciones
    K->>W: aprobar semana de un contador
    W->>API: POST /semanas/{id}/aprobar
    API->>DB: congelar nivel y costo, bloques a Aprobado, cerrar semana
    API-->>W: semana aprobada
```

### 7.4 Máquina de estados: Bloque

```mermaid
stateDiagram-v2
    [*] --> Sugerido : englobe automático
    [*] --> Pendiente : registro manual
    Sugerido --> SinClasificar : sin cliente
    SinClasificar --> Pendiente : contador asigna cliente
    Sugerido --> Pendiente : contador revisa
    Pendiente --> Confirmado : confirmar día
    Sugerido --> Descartado : descartar
    Pendiente --> Descartado : descartar
    Confirmado --> Pendiente : devuelto por coordinador
    Confirmado --> Aprobado : coordinador aprueba
    Aprobado --> EnCorreccion : permiso fuera de plazo
    EnCorreccion --> Aprobado : coordinador reaprueba
    Descartado --> [*]
    Aprobado --> [*]
```

### 7.5 Máquina de estados: Orden

```mermaid
stateDiagram-v2
    [*] --> Generada : periodo abre (CU-09)
    Generada --> Asignada : coordinador asigna
    Asignada --> EnProceso : primer bloque confirmado
    EnProceso --> EnRevision : contador la marca terminada
    EnRevision --> EnProceso : coordinador pide cambios
    EnRevision --> Concluida : coordinador acepta
    Asignada --> Vencida : pasa la fecha sin avance
    EnProceso --> Vencida : pasa la fecha
    Vencida --> Concluida : se termina tarde
    Concluida --> [*]
```

## 8. Arquitectura

### 8.1 Diagrama de componentes

La API sigue las capas de SISCONINT (rutas, permisos, servicios, repositorios, modelos). Los componentes nuevos son el conector, la ingesta, el motor de clasificación y englobe, el de planeación y el de costeo.

```mermaid
flowchart LR
    subgraph PC["«device» PC"]
        AWc["«component» ActivityWatch"]
        EXT["«component» Extensión navegador"]
        CNc["«component» Conector Python"]
        EXT --> AWc
        CNc -- IE-01 REST local --> AWc
    end
    subgraph API["«component» API STC (Flask)"]
        ING[Ingesta de eventos]
        CLS[Motor de clasificación y englobe]
        CNC[Conciliación y aprobación]
        PLN[Planeación: obligaciones, órdenes, agenda]
        CST[Costeo y reportes]
        ADMc[Catálogos, reglas, permisos, bitácora]
        SYN[Sincronización con proveedor]
        JOB[Tareas programadas]
    end
    WEB["«component» Web React"]
    DB[("«database» PostgreSQL")]
    MOCK["«component» API proveedor (mock)"]
    CNc -- IE-02 HTTPS --> ING
    ING --> CLS
    WEB -- REST/JSON --> CNC
    WEB --> PLN
    WEB --> CST
    WEB --> ADMc
    JOB --> PLN
    JOB --> CLS
    SYN -- IE-03 --> MOCK
    ING --> DB
    CLS --> DB
    CNC --> DB
    PLN --> DB
    CST --> DB
    ADMc --> DB
    SYN --> DB
```

### 8.2 Diagrama de despliegue

```mermaid
flowchart LR
    subgraph N1["«device» PC del colaborador (Windows 11 / macOS)"]
        D1["ActivityWatch"]
        D2["Conector (servicio de usuario)"]
        D3["Navegador con extensión AW"]
        D9["SQLite cola local cifrada"]
    end
    subgraph N2["«device» Servidor de aplicación (Windows, red local)"]
        subgraph E1["«execution environment» Docker o Waitress"]
            D4["api-stc"]
            D5["web-stc (archivos estáticos)"]
            D6["scheduler"]
        end
        D7[("PostgreSQL 15+")]
    end
    subgraph N3["«device» Equipo de demo"]
        D8["mock-proveedor"]
        D10["simulador de jornadas"]
    end
    D2 -- "HTTPS 443, LAN" --> D4
    D3 -- "HTTPS 443, LAN" --> D5
    D4 -- "TCP 5432" --> D7
    D6 --> D7
    D4 -- HTTP --> D8
    D10 -- "HTTPS, carga de eventos" --> D4
```

Para producción, el mismo despliegue se agrega dentro del servidor de Escritorio Remoto (conector por sesión) sin cambiar la API; queda fuera de esta versión.

## 9. Historias de usuario (backlog)

Las historias traducen los requerimientos a unidades de trabajo para los sprints. Se adoptan las 25 historias del análisis de Amaury (formato Como / Quiero / Para, criterios Dado / Cuando / Entonces), con los ajustes de la tabla siguiente, y se agregan 9 historias para lo que ese análisis no cubre: aprobación, planeación, costeo, Escritorio Remoto y privacidad.

### 9.1 Historias adoptadas (HU-01 a HU-25)

| Épica | Historias | RF del ERS | Ajuste en v0.2 |
| --- | --- | --- | --- |
| 1 Agente local | HU-01 a HU-04 | RF-CAP-01, 02, 04, 08, 09, RN-01 | HU-01: el agente es ActivityWatch + conector; soporta Windows 10 o superior y macOS. HU-02 c.3: la ruta de archivo queda como deseable (TBD-11) |
| 2 Catálogo | HU-05 a HU-08 | RF-ADM-02, 04, 08, 09, 10 | Ninguno |
| 3 Clasificación | HU-09 a HU-13 | RF-CLA-01 a 03, 08, RN-14 a 16 | HU-13: catálogo de procesos ampliado (defensa fiscal, constancias, atención a cliente, juntas internas) |
| 4 Consolidación | HU-14, HU-15 | RF-CLA-05, 06 | La llave agrega el periodo fiscal y la orden |
| 5 Inactividad y manual | HU-16 a HU-18 | RF-CAP-07, 10, RF-CON-04, 05, 08 | HU-16: si el aviso se ignora, el periodo queda pendiente en la bandeja |
| 6 Conciliación | HU-19 a HU-24 | RF-CON-01 a 03, 09, 10, RN-18 | HU-19 c.4 y HU-20 c.3: solo cuentan para costeo los bloques Aprobados (no basta Confirmado), y un bloque confirmado vuelve a ser editable si el coordinador lo devuelve |
| 7 Aprendizaje | HU-25 | RF-CLA-07, RF-ADM-11, RN-14 | Pasa de Etapa 2 a prioridad S del hackatón |

### 9.2 Historias nuevas (HU-26 a HU-34)

**HU-26 · Reconocer el trabajo en Escritorio Remoto** (RF-CAP-03, RF-CLA-04 · M)

Como contador, quiero que el tiempo en la conexión de Escritorio Remoto cuente y llegue prellenado con la orden que tenía planeada, para no perder ni reconstruir el trabajo que hago en el servidor.

1. Dado que la ventana activa es la conexión de Escritorio Remoto, cuando pasan 10 minutos, entonces se registra un evento "Trabajo en servidor" de 10 minutos.
2. Dado que tengo asignada la orden "Nómina 2ª quincena – Cliente A" con vencimiento hoy, cuando se genera el bloque de Trabajo en servidor, entonces llega con esa orden propuesta.
3. Dado que no tengo órdenes planeadas, cuando se genera el bloque, entonces queda Sin clasificar.

**HU-27 · Aprobar la semana del equipo** (RF-APR-01, 02, 04 · M)

Como coordinador, quiero revisar y aprobar las horas de cada persona de mi equipo, para que solo datos validados entren al costeo.

1. Dado que terminó la semana, cuando abro la vista de aprobación, entonces veo por persona horas confirmadas, días sin conciliar y desviación contra lo planeado.
2. Dado una persona con todos sus días conciliados, cuando apruebo su semana, entonces sus bloques pasan a Aprobado con nivel y costo congelados.
3. Dado una persona con días sin conciliar, cuando intento aprobar, entonces el sistema lo impide e indica los días faltantes.

**HU-28 · Devolver bloques con comentario** (RF-APR-02 · M)

Como coordinador, quiero devolver bloques dudosos con un comentario, para que el contador los corrija.

1. Dado un bloque confirmado, cuando lo devuelvo con el comentario "Este tiempo es de Cliente B", entonces vuelve a Pendiente en la bandeja del contador con el comentario visible.
2. Dado un bloque devuelto, cuando el contador lo corrige y confirma, entonces reaparece en mi vista de aprobación.

**HU-29 · Corregir una semana cerrada** (RF-APR-03, RN-07 · S)

Como contador, quiero pedir permiso para corregir una semana ya aprobada, para arreglar un error sin perder el control.

1. Dado una semana aprobada, cuando intento editar un bloque, entonces el sistema me ofrece solicitar permiso con motivo.
2. Dado que el coordinador otorga el permiso, cuando pasan 48 h, entonces el permiso vence y la semana se vuelve a bloquear.
3. Dado cualquier cambio con permiso, cuando se guarda, entonces queda en bitácora con valor anterior y nuevo.

**HU-30 · Generar las órdenes del periodo** (RF-PLA-01, 02, RN-09 · M)

Como coordinador, quiero que al abrir cada periodo se creen solas las órdenes de mis clientes, para no capturar el trabajo recurrente a mano.

1. Dado que Cliente A tiene la obligación mensual "Declaración provisional" con vencimiento el día 17, cuando inicia diciembre, entonces se crea la orden "Declaración provisional dic. – Cliente A" con vencimiento el 17 de diciembre.
2. Dado que esa orden ya existe, cuando el proceso vuelve a correr, entonces no se duplica.

**HU-31 · Ver la carga semanal del equipo** (RF-PLA-03 a 05, RN-11 · M)

Como coordinador, quiero ver las horas planeadas de cada persona contra sus horas disponibles, para repartir el trabajo antes de que se acumulen vencimientos.

1. Dado órdenes asignadas con horas estándar, cuando abro la vista de carga, entonces veo por persona horas planeadas, disponibles y avance real.
2. Dado una persona con más horas planeadas que disponibles, cuando se muestra, entonces aparece marcada como sobrecargada.
3. Dado una orden que requiere nivel 3, cuando intento asignarla a un contador de nivel 1, entonces el sistema lo impide.

**HU-32 · Consultar el margen por cliente** (RF-COS-01 a 04, RN-12 · M)

Como administradora, quiero ver cuánto me cuesta cada cliente frente a su iguala, para decidir si ajusto honorarios o la forma de atenderlo.

1. Dado un mes con horas aprobadas, cuando abro el tablero de rentabilidad, entonces veo por cliente iguala, costo, margen y margen porcentual, ordenados de menor a mayor margen.
2. Dado un cliente sin iguala registrada, cuando se calcula el margen, entonces aparece señalado como "sin iguala" en lugar de ocultarse.
3. Dado un bloque confirmado pero no aprobado, cuando se calcula el margen, entonces no se incluye.

**HU-33 · Excluir aplicaciones y pausar la captura** (RF-CAP-05, 06, RN-08 · M)

Como contador, quiero que mis aplicaciones personales nunca se registren y poder pausar la captura, para usar mi PC sin exponer mi vida privada.

1. Dado que el dominio de mi banco personal está en exclusiones, cuando lo visito, entonces ningún evento llega al servidor.
2. Dado que activo la pausa privada, cuando uso la PC 15 minutos, entonces no se envía nada y el ícono muestra "En pausa".

**HU-34 · Dar consentimiento informado** (RNF-11 · M)

Como colaborador, quiero leer y aceptar el aviso de privacidad antes de que empiece la captura, para saber qué se registra y para qué.

1. Dado que instalo el conector por primera vez, cuando inicio sesión, entonces se muestra el aviso de privacidad y la captura no inicia hasta que lo acepto.
2. Dado que acepté, cuando la administradora consulta mi ficha, entonces ve la fecha de mi consentimiento.

## 10. Trazabilidad y pendientes

### 10.1 Matriz de trazabilidad

Cada objetivo de negocio llega a requerimientos, casos de uso, modelos y a una prueba de aceptación. Las pruebas PA se derivan de los criterios de aceptación de la sección 3.

| Objetivo | Requerimientos | Casos de uso | Modelos | Prueba de aceptación |
| --- | --- | --- | --- | --- |
| OB-1 Costo y margen por cliente | RF-COS-01 a 04, RF-APR-04, RF-ADM-03, RN-05, RN-06, RN-12 | CU-07, CU-10 | 6.1, 7.3, 7.4 | PA-01: con un mes simulado, el margen por cliente coincide con el cálculo manual |
| OB-2 Sin captura manual | RF-CAP-01 a 07, RF-CLA-01 a 07, RF-CON-01 a 05, RNF-03 a 05, RNF-12 | CU-01 a CU-05 | 7.1, 7.2, 7.4 | PA-02: un día real se concilia en menos de 5 min con menos de 10% sin clasificar |
| OB-3 Planear la carga | RF-PLA-01 a 05, RN-09 a 11 | CU-08, CU-09 | 6.1, 7.5 | PA-03: al abrir el periodo se crean las órdenes y la vista de carga muestra sobrecargas |
| OB-4 Evidencia para el cliente | RF-CLA-06, RF-COS-05, 06, RF-ADM-06 | CU-11 | 6.2 | PA-04: el PDF del mes de un cliente coincide con sus horas aprobadas |
| Transversal: privacidad y seguridad | RF-CAP-05, 06, RNF-07 a 11, RN-01, RN-08, RN-13 | CU-01, CU-12 | 8.2 | PA-05: pruebas por rol sin accesos indebidos; sitio excluido nunca llega a la base |

### 10.2 Pendientes por definir (TBD)

- [x] TBD-1. Entrega: 4 de diciembre de 2026, equipo apoyado en Claude Max, Claude Pro y otras IA (anexo A.4).
- [x] TBD-2. Gran parte del trabajo es en Escritorio Remoto; el agente es solo para la demo y no habrá acceso al servidor.
- [x] TBD-3. Cobranza: iguala por paquete + extras (anexo A.1).
- [x] TBD-4. Obligaciones: plantillas por tipo de contribuyente con datos de prueba (anexo A.2).
- [x] TBD-5. Planeación mixta: cartera fija y asignación del coordinador (RF-PLA-07).
- [x] TBD-6. Los autores de SISCONINT y Contability\_Project autorizaron el uso total de su código.
- [x] TBD-7. Navegador: preparar para Brave; Mac casi no se usa y queda fuera.
- [x] TBD-8. Costos por nivel: datos de prueba para el desarrollo.
- [ ] TBD-9. Contrato real de la API del proveedor externo (por ahora, mock definido por el equipo).
- [ ] TBD-10. Texto del aviso de privacidad y política de monitoreo, revisados por un abogado (RNF-11).
- [ ] TBD-11. Si ActivityWatch entrega la ruta completa del archivo en Windows (RF-CAP-09).
- [ ] TBD-12. Si el despacho dará acceso a la base del sistema principal o solo a su API.
- [ ] TBD-13. Cómo se capturará la actividad y la inactividad en producción, dado que el agente es solo para la demo.
- [ ] TBD-14. Plazo de conservación de las evidencias fotográficas.
- [x] Aspel: se desconoce; la clasificación no depende de él (RN-23).

### 10.3 Conciliación con el análisis de Amaury

Los dos documentos coinciden en el núcleo del tracker (captura, motor de 4 niveles, englobe, inactividad, conciliación). Las 27 funcionalidades de Amaury quedan cubiertas en este ERS. Las diferencias y cómo se resolvieron:

| Tema | Análisis de Amaury | ERS v0.1 | Decisión en v0.2 |
| --- | --- | --- | --- |
| Base de datos | Construir sobre el modelo del sistema principal, reutilizando usuarios, roles y clientes | Sistema autónomo sobre SISCONINT | Tablas del tracker en esquema propio `tracker`; catálogo maestro desde el mock o la API del proveedor. Integrar con su base solo si el despacho la habilita (TBD-12). Su lista de lo que hay que pedir al despacho se adopta como checklist de integración |
| Agente | Propio, servicio en Windows y macOS, muestreo de 2 s, con ruta de archivo | ActivityWatch + conector | Se mantiene ActivityWatch + conector por tiempo y costo; la ruta de archivo queda como deseable (TBD-11) |
| Roles | Colaborador y Administrador | Contador, Coordinador, Administradora | Tres roles: Juan confirmó que el coordinador aprueba las horas |
| Estados del bloque | Pendiente, Confirmado, Descartado | Agrega Sugerido, Sin clasificar, Aprobado, En corrección | Se mantienen los del ERS (sección 7.4) |
| Qué cuenta para costeo | Bloques confirmados | Bloques aprobados | Solo aprobados (RN-05) |
| Alcance | Las 27 funcionalidades de la especificación | Agrega aprobación, planeación y costeo | Se mantiene el alcance ampliado: el costeo es la necesidad de fondo del cliente |
| Inactividad | Ventana emergente en la PC | Se resuelve en la bandeja | Ambas: aviso en la PC (S) y la bandeja como respaldo (M) |
| Escritorio Remoto | No se considera | "Trabajo en servidor" | Se agrega HU-26 |
| Precisión de criterios | Detallados (ambigüedad de alias, precedencia, ruta duplicada, motivo de ajuste) | Más generales | Se adoptan los de Amaury: sección 3.8 y RN-14 a RN-18 |
| Aprendizaje | Etapa 2 | Prioridad S | Prioridad S en el hackatón |
| Historias de usuario | 25 historias con Dado / Cuando / Entonces | No tenía | Se adoptan y se agregan 9 (sección 9) |

### 10.4 Control de versiones del documento

| Versión | Fecha | Cambios |
| --- | --- | --- |
| 0.3 | 3 dic. 2026 | Respuestas de Juan: resumen ejecutivo; inactividad con motivo y evidencia; planeación mixta; cobranza por iguala de paquete + extras; plantillas de obligaciones; Brave; sin Aspel; requerimientos RF-INA, RF-COB, RF-PLA-07 y 08, RF-CAP-11; reglas RN-19 a RN-23; anexo A con el análisis y el plan para mañana; pendientes actualizados |
| 0.2 | 3 dic. 2026 | Integra el análisis de Amaury: 11 requerimientos funcionales nuevos (3.8), reglas RN-14 a RN-18, esquema propio `tracker` y modelo de clases actualizado, historias de usuario (25 adoptadas y 9 nuevas), TBD-11 y TBD-12, tabla de conciliación (10.3) |
| 0.1 | 3 dic. 2026 | Primera versión: requerimientos, casos de uso, modelos UML y trazabilidad, a partir del análisis y del plan del hackatón |

## Anexo A. Análisis de decisiones v0.3

### A.1 Modelo de cobranza recomendado

**Recomendación: iguala mensual por paquete de servicios, con precio calculado por indicadores de volumen del cliente, más servicios extraordinarios cotizados aparte, todo bajo contrato escrito con ajuste anual.** Es lo que da al cliente un pago predecible y al despacho un margen protegido, y el sistema aporta el dato de horas reales para fijar y revisar el precio.

| Modelo | Ventaja | Problema para este despacho |
| --- | --- | --- |
| Iguala fija igual para todos | Simple | Clientes grandes subsidiados por los chicos; es lo que hoy no se puede medir |
| Por hora | Refleja el esfuerzo | Castiga la eficiencia, genera discusiones y el cliente no puede presupuestar |
| Por servicio o transacción | Claro por entregable | Muchas facturas pequeñas; difícil en servicios recurrentes |
| Por valor o éxito | Alto margen en casos especiales | Solo aplica a defensa fiscal; no a lo recurrente |
| **Iguala por paquete + extras** | Predecible para el cliente; margen ajustable con datos | Requiere medir horas reales: justo lo que hace este sistema |

**Cómo se aplica:**

1. **Contrato de prestación de servicios profesionales por escrito.** Alcance por servicio, entregables, fechas en que el cliente entrega su información (p. ej. incidencias de nómina antes de una fecha límite), qué se considera extra, tarifa por hora por nivel para extras, forma y fecha de pago, ajuste anual, confidencialidad y aviso de privacidad. El Código de Ética del IMCP no fija montos, pero pide informar al cliente términos, alcance y base de los honorarios, y que estos cubran elaboración, supervisión e insumos ([Forbes, 2024](https://www.forbes.com.mx/como-establece-sus-honorarios-un-contador-confiable/)).
2. **Precio de la iguala.** Horas estándar del paquete × costo por hora del nivel que lo ejecuta × (1 + margen objetivo), escalado por indicadores: trabajadores en nómina, CFDI al mes, régimen y número de obligaciones. Al inicio, las horas estándar son estimadas; después salen de las horas aprobadas (RN-10).
3. **Extras cotizados por escrito antes de hacerlos:** defensa fiscal, regularizaciones, declaraciones anuales si no están en el paquete, trámites, urgencias y retrabajo causado por el cliente (RN-21).
4. **Ajuste anual** por INPC y por cambio en los indicadores (RN-22); el tablero de margen señala a los clientes que ya cuestan más de lo que pagan.
5. **Facturación y retenciones.** CFDI de ingreso con IVA al 16%. Si el despacho factura como persona física a un cliente persona moral, el cliente retiene 10% de ISR (1.25% si el despacho tributa en RESICO) y dos terceras partes del IVA; si el despacho es persona moral, esas retenciones no aplican ([siemprealdía, 2026](https://siemprealdia.co/mexico/fiscal/retenciones-isr-e-iva/)). El sistema solo exporta el resumen para facturar (RF-COB-04).
6. **Cobro anticipado** de la iguala al inicio del mes y reporte de extras por cobrar al cierre.

Esto es una propuesta de diseño; los términos del contrato deben revisarse con el abogado del despacho.

### A.2 Calendario de obligaciones por cliente

Cada cliente recibe una **plantilla de obligaciones** según su tipo (persona moral, persona física con actividad empresarial, RESICO, patrón con nómina). Al abrir cada periodo, cada obligación genera una orden con su vencimiento, responsable (el contador de la cartera) y horas estándar. Las fechas son configurables porque cambian con la Resolución Miscelánea y por estado; las de esta tabla son para los datos de prueba.

| Obligación | Servicio | Periodicidad | Vencimiento típico | Aplica a |
| --- | --- | --- | --- | --- |
| Pago provisional de ISR | Impuestos | Mensual | Día 17 del mes siguiente | PM, PF, RESICO |
| Declaración de IVA | Impuestos | Mensual | Día 17 del mes siguiente | PM, PF, RESICO |
| Entero de retenciones (salarios, honorarios) | Impuestos / Nóminas | Mensual | Día 17 del mes siguiente | Quien retiene |
| DIOT | Impuestos | Mensual | Según la RMF vigente (configurable) | PM, PF |
| Contabilidad electrónica (balanza) | Contabilidad | Mensual | Según la RMF vigente (configurable) | PM, PF obligadas |
| Contabilidad del mes (registro, conciliaciones) | Contabilidad | Mensual | Antes del provisional | Todos con contabilidad |
| Nómina y timbrado de CFDI | Nóminas | Semanal, quincenal o mensual | Fecha de pago | Patrones |
| Cuotas IMSS | Nóminas | Mensual | Día 17 del mes siguiente | Patrones |
| RCV e Infonavit | Nóminas | Bimestral | Día 17 del mes siguiente al bimestre | Patrones |
| Impuesto sobre nómina estatal | Nóminas | Mensual | Según el estado (configurable) | Patrones |
| Prima de riesgo de trabajo | Nóminas | Anual | Febrero | Patrones |
| Constancias e informativa de sueldos | Nóminas | Anual | Febrero | Patrones |
| Declaración anual | Impuestos | Anual | 31 de marzo (PM), abril (PF) | PM, PF |
| PTU | Nóminas | Anual | Mayo (PM), junio (PF) | Patrones obligados |
| Aguinaldo | Nóminas | Anual | 20 de diciembre | Patrones |
| Constancia de situación fiscal y opinión de cumplimiento | Constancias | A solicitud | Según solicitud | Todos |
| Requerimientos y defensa fiscal | Defensa fiscal (extra) | Por evento | Plazo del requerimiento | Según caso |

Fuente de fechas mensuales y anuales de personas morales: [BBVA, calendario fiscal 2026](https://www.bbva.com/es/mx/empresas/calendario-fiscal-2026-para-personas-morales-en-mexico-y-fechas-esenciales-del-sat/). Plazos de IMSS, PTU y aguinaldo según la Ley del Seguro Social y la Ley Federal del Trabajo; deben verificarse antes de producción.

**Lo que permite planear:** la agenda muestra los picos (cada día 17, el cierre anual de marzo y abril, diciembre con aguinaldo), la vista de carga suma las horas estándar de las órdenes de cada contador y el coordinador reasigna antes de que se acumulen vencimientos.

### A.3 Inactividad con motivo y evidencia

Como gran parte del trabajo ocurre en Escritorio Remoto, la inactividad y las salidas son la principal fuente de tiempo sin registrar. El flujo propuesto:

1. El agente detecta inactividad igual o mayor al umbral (5 min por defecto).
2. Al volver, el colaborador elige el motivo (RF-INA-01). Si no contesta, queda pendiente en la bandeja.
3. Si fue una salida del despacho, adjunta foto o evidencia desde la PC o desde el celular con un código QR (RF-INA-02). Ejemplos: acuse del SAT, ticket de estacionamiento, foto en la oficina del cliente.
4. Al final de la jornada ajusta la duración y asigna cliente y orden (RF-INA-04).
5. El coordinador ve motivo y evidencia al aprobar (RF-INA-05).

Cuidados de privacidad: una foto puede contener datos personales de terceros, así que solo la ven el colaborador, su coordinador y la administradora, no se guarda ubicación sin consentimiento y se define un plazo de conservación (TBD-14). Después del hackatón hay que decidir cómo se detecta la inactividad en producción, porque el agente es solo para la demo (TBD-13).

### A.4 Plan de construcción para la entrega de mañana

Con Claude Max, Claude Pro y otras IA, cada integrante puede llevar un frente en paralelo. La condición para que eso funcione es **fijar los contratos primero**: esquema de base de datos y API (OpenAPI) congelados en la primera hora, para que cada IA genere código compatible sin esperar a los demás.

| Frente | Alcance | Entregable |
| --- | --- | --- |
| 1. Base y datos | SISCONINT en Windows, esquema `tracker`, 6 niveles, clientes con paquete e iguala, plantillas de obligaciones, datos de prueba (\~100 clientes, 15 colaboradores, un mes simulado) | Base cargada y login por rol |
| 2. Captura | Conector de ActivityWatch (Windows, Brave), cola local, Trabajo en servidor, detección de inactividad | Eventos reales de una PC llegando a la API |
| 3. Motor | Reglas por ruta/título, RFC, alias y herencia; englobe; generación de órdenes desde obligaciones | Bloques sugeridos del mes simulado |
| 4. Bandeja e inactividad | Bandeja diaria con sus acciones, motivo de inactividad, carga de evidencia (incluido QR al celular), ajustes al final de la jornada | Un día conciliado en vivo |
| 5. Coordinación y costeo | Aprobación semanal, agenda con semáforo, carga por persona, margen por cliente (iguala + extras − costo), extras por cobrar | Tablero que muestra un cliente con margen negativo |

**Secuencia:**

1. Hora 0 a 1: contratos (esquema y API), reparto de frentes, repositorio común.
2. Horas 1 a 6: construcción en paralelo; integración cada 2 horas contra la rama principal.
3. Horas 6 a 8: integración completa con el mes simulado y corrección de errores.
4. Horas 8 a 10: guion de demo, dos ensayos completos, respaldo en video por si algo falla en vivo.

**Qué se recorta si no alcanza el tiempo, en este orden:** extras por cobrar y precio sugerido de iguala, agenda (dejar solo la lista de órdenes), herencia temporal, QR al celular (dejar solo carga desde la PC). Lo que no se recorta: captura, bandeja con motivo de inactividad, aprobación y margen por cliente, porque son el ciclo completo de la demo.
