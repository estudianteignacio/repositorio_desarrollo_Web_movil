const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const crypto = require('crypto');
const Usuario = require('./models/usuario');

const app = express();
app.use(cors());
app.use(express.json());

mongoose.connect('mongodb://localhost:27017/bdunab2')
  .then(() => console.log('>>> [Clients Service] Conectado a MongoDB local'))
  .catch(err => console.error(err));

const INTERNAL_SECRET_KEY = process.env.INTERNAL_GATEWAY_SECRET || "sk_live_unab_gateway_secure_token_2026";
const hashPassword = (pass) => crypto.createHash('sha256').update(String(pass)).digest('hex');

app.use((req, res, next) => {
  const secretHeader = req.headers['x-gateway-secret'];
  if (!secretHeader || secretHeader !== INTERNAL_SECRET_KEY) {
    return res.status(403).json({ error: "Acceso Denegado: Se requiere credencial de integración válida. Prohibido acceso directo." });
  }
  next();
});

app.get('/clients', async (req, res) => {
  try {
    const usuarios = await Usuario.find().select('-pass');
    res.json(usuarios);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/clients/register', async (req, res) => {
  try {
    const { nombre, apellido, correo, pass, telefono, direccion, rol } = req.body;
    const nuevo = new Usuario({
      nombre,
      apellido,
      correo,
      pass: hashPassword(pass),
      telefono,
      direccion,
      rol: rol || 'CLIENTE'
    });
    await nuevo.save();
    const respuesta = nuevo.toObject();
    delete respuesta.pass;
    res.status(201).json(respuesta);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post('/clients/login', async (req, res) => {
  try {
    const { correo, pass } = req.body;
    const usuario = await Usuario.findOne({ correo });
    const passValida = usuario && (usuario.pass === hashPassword(pass) || usuario.pass === pass);
    if (!passValida) return res.status(401).json({ error: 'Credenciales inválidas' });

    const respuesta = usuario.toObject();
    delete respuesta.pass;
    res.json(respuesta);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.put('/clients/:id', async (req, res) => {
  try {
    if (req.body.pass) req.body.pass = hashPassword(req.body.pass);
    const clienteActualizado = await Usuario.findByIdAndUpdate(
      req.params.id,
      req.body,
      { new: true, runValidators: true }
    ).select('-pass');
    if (!clienteActualizado) {
      return res.status(404).json({ error: 'Cliente no encontrado' });
    }
    res.json(clienteActualizado);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.delete('/clients/:id', async (req, res) => {
  try {
    const clienteEliminado = await Usuario.findByIdAndDelete(req.params.id);
    if (!clienteEliminado) {
      return res.status(404).json({ error: 'Cliente no encontrado' });
    }
    res.json({ mensaje: 'Cliente eliminado exitosamente', id: req.params.id });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.listen(8001, () => console.log('Clients Service corriendo en puerto 8001'));