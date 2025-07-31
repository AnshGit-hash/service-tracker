"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Plus, LogOut, Users, Package, Building2, DollarSign, Edit } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { CreateEmployeeModal } from "@/components/modals/create-employee-modal"
import { CreateProductModal } from "@/components/modals/create-product-modal"
import { CreateCompanyModal } from "@/components/modals/create-company-modal"
import { EditEmployeeModal } from "@/components/modals/edit-employee-modal"
import { EditProductModal } from "@/components/modals/edit-product-modal"
import { EditCompanyModal } from "@/components/modals/edit-company-modal"
import { Badge } from "@/components/ui/badge"

interface Employee {
  id: string
  name: string
  email: string
  phone: string
  role: string
  status: "active" | "inactive"
  createdAt: string
}

interface Product {
  id: string
  name: string
  model: string
  companyId: string
  companyName: string
  category: string
  warranty: number
  serviceCharge: number
}

interface Company {
  id: string
  name: string
  address: string
  contact: string
  email: string
  website?: string
}

export function FirmAdminDashboard() {
  const { user, logout } = useAuth()
  const [employees, setEmployees] = useState<Employee[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [companies, setCompanies] = useState<Company[]>([])
  const [showCreateEmployee, setShowCreateEmployee] = useState(false)
  const [showCreateProduct, setShowCreateProduct] = useState(false)
  const [showCreateCompany, setShowCreateCompany] = useState(false)
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [editingCompany, setEditingCompany] = useState<Company | null>(null);

  useEffect(() => {
    if (user?.firmId) {
      fetchEmployees()
      fetchProducts()
      fetchCompanies()
    }
  }, [user])

  const fetchEmployees = async () => {
    try {
      const response = await fetch(`/api/firm-admin/employees`)
      if (response.ok) setEmployees(await response.json())
    } catch (error) { console.error("Error fetching employees:", error) }
  }

  const fetchProducts = async () => {
    try {
      const response = await fetch(`/api/firm-admin/products`)
      if (response.ok) setProducts(await response.json())
    } catch (error) { console.error("Error fetching products:", error) }
  }

  const fetchCompanies = async () => {
    try {
      const response = await fetch(`/api/firm-admin/companies`)
      if (response.ok) setCompanies(await response.json())
    } catch (error) { console.error("Error fetching companies:", error) }
  }

  return (
    <div className="min-h-screen bg-gray-900">
      {/* Header */}
      <header className="bg-gray-800 shadow-sm border-b border-gray-700">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center py-4">
            <div>
              <h1 className="text-2xl font-bold text-white">Firm Admin Dashboard</h1>
              <p className="text-sm text-gray-300">{user?.firmName} - Welcome, {user?.name}</p>
            </div>
            <div className="flex items-center space-x-4">
              <Button onClick={logout} variant="outline" className="border-gray-600 text-white hover:bg-gray-700 bg-transparent"><LogOut className="h-4 w-4 mr-2" />Logout</Button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Stats Cards */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Employees</CardTitle><Users className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{employees.length}</div><p className="text-xs text-gray-400">Active employees</p></CardContent></Card>
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Products</CardTitle><Package className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{products.length}</div><p className="text-xs text-gray-400">Serviceable products</p></CardContent></Card>
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Companies</CardTitle><Building2 className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{companies.length}</div><p className="text-xs text-gray-400">Partner companies</p></CardContent></Card>
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Avg Service Cost</CardTitle><DollarSign className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">₹{products.length > 0 ? Math.round(products.reduce((sum, p) => sum + p.serviceCharge, 0) / products.length) : 0}</div><p className="text-xs text-gray-400">Average repair cost</p></CardContent></Card>
        </div>

        {/* Tabs */}
        <Tabs defaultValue="employees" className="space-y-6">
          <TabsList className="bg-gray-800 border-gray-700">
            <TabsTrigger value="employees" className="data-[state=active]:bg-red-600">Employees</TabsTrigger>
            <TabsTrigger value="products" className="data-[state=active]:bg-red-600">Products</TabsTrigger>
            <TabsTrigger value="companies" className="data-[state=active]:bg-red-600">Companies</TabsTrigger>
          </TabsList>

          {/* Employees Tab */}
          <TabsContent value="employees" className="space-y-6">
            <div className="flex justify-between items-center">
              <h2 className="text-xl font-semibold text-white">Employees</h2>
              <Button onClick={() => setShowCreateEmployee(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Add Employee</Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {employees.map((employee) => (
                <Card key={employee.id} className="bg-gray-800 border-gray-700 flex flex-col">
                  <CardHeader><div className="flex justify-between items-start"><div><CardTitle className="text-white">{employee.name}</CardTitle><CardDescription className="text-gray-400">{employee.email}</CardDescription></div><Badge variant={employee.status === "active" ? "default" : "secondary"} className={employee.status === "active" ? "bg-green-600" : "bg-gray-600"}>{employee.status}</Badge></div></CardHeader>
                  <CardContent className="flex-grow space-y-1"><p><strong>Phone:</strong> {employee.phone}</p><p><strong>Role:</strong> {employee.role}</p><p><strong>Joined:</strong> {new Date(employee.createdAt).toLocaleDateString()}</p></CardContent>
                  <div className="p-4 pt-0"><Button onClick={() => setEditingEmployee(employee)} variant="outline" className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent"><Edit className="h-4 w-4 mr-2" />Edit Employee</Button></div>
                </Card>
              ))}
            </div>
          </TabsContent>

          {/* Products Tab */}
          <TabsContent value="products" className="space-y-6">
            <div className="flex justify-between items-center">
              <h2 className="text-xl font-semibold text-white">Products</h2>
              <Button onClick={() => setShowCreateProduct(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Add Product</Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {products.map((product) => (
                <Card key={product.id} className="bg-gray-800 border-gray-700 flex flex-col">
                  <CardHeader><CardTitle className="text-white">{product.name}</CardTitle><CardDescription className="text-gray-400">{product.model}</CardDescription></CardHeader>
                  <CardContent className="flex-grow space-y-2"><p><strong>Company:</strong> {product.companyName}</p><p><strong>Category:</strong> {product.category}</p><p><strong>Warranty:</strong> {product.warranty} months</p><div className="flex justify-between items-center pt-2"><span className="text-gray-400">Service Charge:</span><span className="text-red-400 font-semibold">₹{product.serviceCharge}</span></div></CardContent>
                  <div className="p-4 pt-0"><Button onClick={() => setEditingProduct(product)} variant="outline" className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent"><Edit className="h-4 w-4 mr-2" />Edit Product</Button></div>
                </Card>
              ))}
            </div>
          </TabsContent>

          {/* Companies Tab */}
          <TabsContent value="companies" className="space-y-6">
            <div className="flex justify-between items-center">
              <h2 className="text-xl font-semibold text-white">Companies</h2>
              <Button onClick={() => setShowCreateCompany(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Add Company</Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {companies.map((company) => (
                <Card key={company.id} className="bg-gray-800 border-gray-700 flex flex-col">
                  <CardHeader><CardTitle className="text-white">{company.name}</CardTitle><CardDescription className="text-gray-400">{company.email}</CardDescription></CardHeader>
                  <CardContent className="flex-grow space-y-1"><p><strong>Address:</strong> {company.address}</p><p><strong>Contact:</strong> {company.contact}</p>{company.website && (<p><strong>Website:</strong> {company.website}</p>)}</CardContent>
                  <div className="p-4 pt-0"><Button onClick={() => setEditingCompany(company)} variant="outline" className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent"><Edit className="h-4 w-4 mr-2" />Edit Company</Button></div>
                </Card>
              ))}
            </div>
          </TabsContent>
        </Tabs>
      </main>

      {/* Modals */}
      {showCreateEmployee && (<CreateEmployeeModal onClose={() => setShowCreateEmployee(false)} onSubmit={() => { setShowCreateEmployee(false); fetchEmployees(); }} />)}
      {showCreateProduct && (<CreateProductModal companies={companies} onClose={() => setShowCreateProduct(false)} onSubmit={() => { setShowCreateProduct(false); fetchProducts(); }} />)}
      {showCreateCompany && (<CreateCompanyModal onClose={() => setShowCreateCompany(false)} onSubmit={() => { setShowCreateCompany(false); fetchCompanies(); }} />)}
      {editingEmployee && (<EditEmployeeModal employee={editingEmployee} onClose={() => setEditingEmployee(null)} onSubmit={() => { setEditingEmployee(null); fetchEmployees(); }} />)}
      {editingProduct && (<EditProductModal product={editingProduct} onClose={() => setEditingProduct(null)} onSubmit={() => { setEditingProduct(null); fetchProducts(); }} />)}
      {editingCompany && (<EditCompanyModal company={editingCompany} onClose={() => setEditingCompany(null)} onSubmit={() => { setEditingCompany(null); fetchCompanies(); }} />)}
    </div>
  )
}
