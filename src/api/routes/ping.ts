export default {
  prefix: '/ping',
  get: {
    '': async () => ({
      status: 'ok',
      timestamp: Date.now(),
      uptime: process.uptime(),
      memory: {
        used: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
        total: Math.round(process.memoryUsage().heapTotal / 1024 / 1024),
        unit: 'MB'
      }
    })
  }
}
