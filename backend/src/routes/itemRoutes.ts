import { Router } from 'express'
import {
  createItem,
  deleteItem,
  getItemById,
  listItems,
  updateItem,
} from '../controllers/itemController.js'
import { requireAuth } from '../middleware/requireAuth.js'

const itemRoutes = Router()

itemRoutes.use(requireAuth)

itemRoutes.get('/', listItems)
itemRoutes.get('/:id', getItemById)
itemRoutes.post('/', createItem)
itemRoutes.patch('/:id', updateItem)
itemRoutes.delete('/:id', deleteItem)

export default itemRoutes
