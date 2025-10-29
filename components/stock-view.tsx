// components/stock-view.tsx
"use client"

import React, { useState, useEffect, useMemo } from 'react';
import { isToday, startOfDay, endOfDay, parseISO } from "date-fns"; // Import parseISO
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Search, Package, Send, Loader2, AlertCircle, X } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { ServiceStatus } from "@/lib/models/serviceRequest.model";
import { Button } from "@/components/ui/button"; // Keep Button for Clear button
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
// Removed Popover, Calendar, CalendarIcon, format, cn imports as they are no longer needed for date input

// Mapping from status keys to labels and colors (reuse from dashboards)
const statusLabels: Record<ServiceStatus, string> = { in_for_service: "In for Service", gone_for_service: "Gone for Service", in_house_repair: "In House Repair", same_day_replacement: "Same Day Replacement", back_from_service: "Back from Service", rejected_for_service: "Rejected for Service", closed: "Closed", };
const statusColors: Record<ServiceStatus, string> = { in_for_service: "bg-blue-600", gone_for_service: "bg-yellow-600", in_house_repair: "bg-purple-600", same_day_replacement: "bg-green-600", back_from_service: "bg-emerald-600", rejected_for_service: "bg-red-600", closed: "bg-gray-500", };

interface StockItem {
    _id: string;
    rmaCode: string;
    productId: string;
    productName: string;
    model: string;
    serialNumber: string;
    status: ServiceStatus;
    requesterName: string;
    lastStatusUpdateDate: string | null; // Dates come as strings from API
}

interface StockData {
    inStockItems: StockItem[];
    sentForServiceItems: StockItem[];
}

type FilterType = 'today' | 'all' | 'range';

// Helper to format Date to YYYY-MM-DD for input value
const formatDateForInput = (date: Date | undefined): string => {
    if (!date) return "";
    // Adjust for timezone offset before formatting to prevent date shifts
    const adjustedDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return adjustedDate.toISOString().split('T')[0];
};


export function StockView() {
    const { toast } = useToast();
    const [stockData, setStockData] = useState<StockData>({ inStockItems: [], sentForServiceItems: [] });
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [searchTerm, setSearchTerm] = useState("");
    const [activeTab, setActiveTab] = useState("inStock");
    const [filterType, setFilterType] = useState<FilterType>('all');
    // --- Store dates as strings (YYYY-MM-DD) from native input ---
    const [startDateString, setStartDateString] = useState<string>("");
    const [endDateString, setEndDateString] = useState<string>("");

    useEffect(() => {
        fetchStockData();
    }, []);

    const fetchStockData = async () => {
        setLoading(true);
        setError(null);
        try {
            const response = await fetch('/api/stock');
            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.error || 'Failed to fetch stock data');
            }
            const data: StockData = await response.json();
            setStockData(data);
        } catch (err: any) {
            setError(err.message);
            toast({
                title: "Error Fetching Stock",
                description: err.message,
                variant: "destructive",
            });
        } finally {
            setLoading(false);
        }
    };

    // Clear date range when switching filter type away from 'range'
    useEffect(() => {
        if (filterType !== 'range') {
            setStartDateString("");
            setEndDateString("");
        }
    }, [filterType]);

    const filteredItems = useMemo(() => {
        let items = activeTab === 'inStock' ? stockData.inStockItems : stockData.sentForServiceItems;

        // Apply search term filter first
        if (searchTerm) {
            const lowerSearch = searchTerm.toLowerCase().trim();
            items = items.filter(item =>
                item.rmaCode?.toLowerCase().includes(lowerSearch) ||
                item.productName?.toLowerCase().includes(lowerSearch) ||
                item.model?.toLowerCase().includes(lowerSearch) ||
                item.serialNumber?.toLowerCase().includes(lowerSearch) ||
                item.requesterName?.toLowerCase().includes(lowerSearch)
            );
        }

        // Apply date filter based on filterType
        if (filterType === 'today') {
            items = items.filter(item =>
                item.lastStatusUpdateDate && isToday(parseISO(item.lastStatusUpdateDate)) // Use parseISO
            );
        } else if (filterType === 'range' && (startDateString || endDateString)) {
            items = items.filter(item => {
                if (!item.lastStatusUpdateDate) return false;
                // Parse the item date string correctly
                const itemDate = startOfDay(parseISO(item.lastStatusUpdateDate));

                // Parse start/end date strings only if they exist
                const start = startDateString ? startOfDay(parseISO(startDateString)) : null;
                const end = endDateString ? endOfDay(parseISO(endDateString)) : null;

                const isAfterStart = start ? itemDate >= start : true;
                const isBeforeEnd = end ? itemDate <= end : true;
                return isAfterStart && isBeforeEnd;
            });
        }
        // No date filtering needed for 'all'

        // Sort by lastStatusUpdateDate descending (most recent first) - applied AFTER filtering
        items.sort((a, b) => {
            const dateA = a.lastStatusUpdateDate ? parseISO(a.lastStatusUpdateDate).getTime() : 0;
            const dateB = b.lastStatusUpdateDate ? parseISO(b.lastStatusUpdateDate).getTime() : 0;
            return dateB - dateA;
        });

        return items;
    }, [activeTab, stockData, searchTerm, filterType, startDateString, endDateString]); // Use date strings in dependency array


    const renderTable = (items: StockItem[], emptyMessage: string) => {
        if (items.length === 0) {
            return <p className="text-center text-gray-400 py-8">{emptyMessage}</p>;
        }

        return (
            <Table>
                <TableHeader>
                    <TableRow className="hover:bg-gray-700/50 border-gray-700">
                        <TableHead className="text-white">Product</TableHead>
                        <TableHead className="text-white">Model</TableHead>
                        <TableHead className="text-white">Serial No.</TableHead>
                        <TableHead className="text-white">Status</TableHead>
                        <TableHead className="text-white">RMA Code</TableHead>
                        <TableHead className="text-white">Requester</TableHead>
                        <TableHead className="text-white">Last Updated</TableHead>
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {items.map((item) => (
                        <TableRow key={`${item._id}-${item.serialNumber}`} className="hover:bg-gray-700/50 border-gray-700">
                            <TableCell className="text-gray-300">{item.productName}</TableCell>
                            <TableCell className="text-gray-300">{item.model}</TableCell>
                            <TableCell className="font-mono text-gray-300 text-xs">{item.serialNumber}</TableCell>
                            <TableCell>
                                <Badge className={`${statusColors[item.status] || 'bg-gray-500'} text-white`}>
                                    {statusLabels[item.status] || item.status}
                                </Badge>
                            </TableCell>
                            <TableCell className="text-gray-300">{item.rmaCode}</TableCell>
                            <TableCell className="text-gray-300">{item.requesterName}</TableCell>
                            <TableCell className="text-gray-400 text-xs">
                                {item.lastStatusUpdateDate ? new Date(item.lastStatusUpdateDate).toLocaleString() : 'N/A'}
                            </TableCell>
                        </TableRow>
                    ))}
                </TableBody>
            </Table>
        );
    };

    return (
        <Card className="bg-gray-800 border-gray-700">
            <CardHeader>
                <CardTitle className="text-white">Stock Overview</CardTitle>
                <div className="flex flex-col md:flex-row gap-4 mt-4 items-center">
                    {/* Search Input */}
                    <div className="relative flex-1 w-full md:w-auto">
                        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" />
                        <Input
                            placeholder="Search by Product, SN, RMA, Requester..."
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            className="pl-10 bg-gray-700 border-gray-600 text-white"
                        />
                    </div>

                    {/* Filter Type Selector */}
                    <div className="w-full md:w-auto">
                        <Select value={filterType} onValueChange={(value: FilterType) => setFilterType(value)}>
                            <SelectTrigger className="w-full md:w-[180px] bg-gray-700 border-gray-600 text-white">
                                <SelectValue placeholder="Filter by date" />
                            </SelectTrigger>
                            <SelectContent className="bg-gray-800 border-gray-600 text-white">
                                <SelectItem value="all">All Time</SelectItem>
                                <SelectItem value="today">Updated Today</SelectItem>
                                <SelectItem value="range">Date Range</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>

                    {/* Conditional Native Date Inputs */}
                    {filterType === 'range' && (
                        <div className="flex gap-2 items-center flex-wrap w-full md:w-auto">
                           {/* Start Date Input */}
                           <Input
                                type="date"
                                value={startDateString}
                                onChange={(e) => setStartDateString(e.target.value)}
                                className="w-full sm:w-[180px] bg-gray-700 border-gray-600 text-white"
                                // Set max date to prevent selecting future dates or dates after endDate
                                max={endDateString || undefined}
                            />
                            {/* End Date Input */}
                            <Input
                                type="date"
                                value={endDateString}
                                onChange={(e) => setEndDateString(e.target.value)}
                                className="w-full sm:w-[180px] bg-gray-700 border-gray-600 text-white"
                                // Set min date to prevent selecting dates before startDate
                                min={startDateString || undefined}
                            />
                            {/* Clear Button for Date Range */}
                            {(startDateString || endDateString) && (
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => { setStartDateString(""); setEndDateString(""); }}
                                    className="text-gray-400 hover:text-white"
                                    title="Clear date range"
                                >
                                    <X className="h-4 w-4" />
                                </Button>
                            )}
                        </div>
                    )}
                </div>
            </CardHeader>
            <CardContent className="p-0">
                <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
                    <TabsList className="bg-gray-900/50 border-b border-gray-700 rounded-none p-0 mx-6">
                        <TabsTrigger
                            value="inStock"
                            className="flex-1 data-[state=active]:bg-red-600 data-[state=active]:text-white rounded-none py-3"
                        >
                            <Package className="h-4 w-4 mr-2" />
                            In Stock ({stockData.inStockItems.length})
                        </TabsTrigger>
                        <TabsTrigger
                            value="sentForService"
                            className="flex-1 data-[state=active]:bg-red-600 data-[state=active]:text-white rounded-none py-3"
                        >
                            <Send className="h-4 w-4 mr-2" />
                            Sent for Service ({stockData.sentForServiceItems.length})
                        </TabsTrigger>
                    </TabsList>
                    <div className="p-6">
                        {loading && (
                            <div className="flex justify-center items-center py-10">
                                <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
                            </div>
                        )}
                        {error && (
                             <div className="flex flex-col items-center justify-center py-10 text-red-400">
                                <AlertCircle className="h-8 w-8 mb-2" />
                                <p>Error loading stock data:</p>
                                <p className="text-sm text-gray-500">{error}</p>
                            </div>
                        )}
                        {!loading && !error && (
                            <>
                                <TabsContent value="inStock" className="mt-0">
                                    <p className="text-sm text-gray-400 mb-4">Showing {filteredItems.length} item(s)</p>
                                    {renderTable(filteredItems, "No items currently in stock matching filters.")}
                                </TabsContent>
                                <TabsContent value="sentForService" className="mt-0">
                                     <p className="text-sm text-gray-400 mb-4">Showing {filteredItems.length} item(s)</p>
                                    {renderTable(filteredItems, "No items currently sent for service matching filters.")}
                                </TabsContent>
                            </>
                        )}
                    </div>
                </Tabs>
            </CardContent>
        </Card>
    );
}