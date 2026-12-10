// components/tally-billing-view.tsx
"use client"

import React, { useState, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Search, Loader2, AlertCircle, Package } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";

// Interface for Tally data
interface TallyItem {
    name: string;
    quantity: string;
    rate: string;
    amount: string;
    serial_numbers: string[];
}

interface TallyVoucher {
    _id: string;
    voucher_number: string;
    date: string; // YYYYMMDD
    party_name: string;
    reference: string;
    items: TallyItem[];
    source_collection: string; // e.g., "ansh_corporation"
}

// Helper to format YYYYMMDD to DD/MM/YYYY
const formatTallyDate = (dateString: string) => {
    if (!dateString || dateString.length !== 8) return dateString;
    return `${dateString.substring(6, 8)}/${dateString.substring(4, 6)}/${dateString.substring(0, 4)}`;
};

/**
 * `collectionsCount`: number of Tally collections connected to the firm (undefined = unknown, show the
 * normal search screen). 0 shows "No Tally data connected" instead of a search that can never match.
 */
export function TallyBillingView({ collectionsCount }: { collectionsCount?: number } = {}) {
    const { toast } = useToast();
    const [searchTerm, setSearchTerm] = useState("");
    const [results, setResults] = useState<TallyVoucher[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [hasSearched, setHasSearched] = useState(false);

    const handleSearch = async (e: React.FormEvent) => {
        e.preventDefault();
        if (searchTerm.trim().length < 3) {
            toast({
                title: "Search Query Too Short",
                description: "Please enter at least 3 characters to search.",
                variant: "destructive"
            });
            return;
        }

        setLoading(true);
        setError(null);
        setHasSearched(true);
        setResults([]);

        try {
            const response = await fetch(`/api/tally/billing-data?q=${encodeURIComponent(searchTerm.trim())}`);
            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.error || 'Failed to fetch billing data.');
            }
            const data: TallyVoucher[] = await response.json();
            setResults(data);
            if (data.length === 0) {
                toast({
                    title: "No Results",
                    description: "No billing records found matching your query.",
                });
            }
        } catch (err: any) {
            setError(err.message);
            toast({
                title: "Error Fetching Data",
                description: err.message,
                variant: "destructive",
            });
        } finally {
            setLoading(false);
        }
    };

    if (collectionsCount === 0) {
        return (
            <Card className="bg-gray-800 border-gray-700">
                <CardHeader>
                    <CardTitle className="text-white">Tally Billing Data</CardTitle>
                </CardHeader>
                <CardContent className="py-10 text-center" role="status">
                    <Package className="h-8 w-8 mx-auto mb-3 text-gray-500" aria-hidden />
                    <p className="text-white font-medium">No Tally data connected</p>
                    <p className="text-sm text-gray-400 mt-1">Your billing data has not been connected yet. Please contact your provider.</p>
                </CardContent>
            </Card>
        );
    }

    return (
        <Card className="bg-gray-800 border-gray-700">
            <CardHeader>
                <CardTitle className="text-white">Tally Billing Data</CardTitle>
                <CardDescription className="text-gray-400">
                    Search for billing history by Serial Number, Party Name, or Voucher Number.
                </CardDescription>
                <form onSubmit={handleSearch} className="flex gap-2 pt-4">
                    <div className="relative flex-1">
                        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" />
                        <Input
                            placeholder="Search by Serial Number, Party Name, Voucher No..."
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            className="pl-10 bg-gray-700 border-gray-600 text-white"
                        />
                    </div>
                    <Button type="submit" className="bg-red-600 hover:bg-red-700" disabled={loading}>
                        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                    </Button>
                </form>
            </CardHeader>
            <CardContent className="p-0">
                <Table>
                    <TableHeader>
                        <TableRow className="hover:bg-gray-700/50 border-gray-700">
                            <TableHead className="text-white">Date</TableHead>
                            <TableHead className="text-white">Voucher No.</TableHead>
                            <TableHead className="text-white">Party Name</TableHead>
                            <TableHead className="text-white">Serial Number(s)</TableHead>
                            <TableHead className="text-white">Source</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {loading && (
                            <TableRow>
                                <TableCell colSpan={5} className="text-center text-gray-400 py-10">
                                    <Loader2 className="h-6 w-6 animate-spin mx-auto mb-2" />
                                    Fetching data...
                                </TableCell>
                            </TableRow>
                        )}
                        {error && (
                            <TableRow>
                                <TableCell colSpan={5} className="text-center text-red-400 py-10">
                                    <AlertCircle className="h-6 w-6 mx-auto mb-2" />
                                    Error: {error}
                                </TableCell>
                            </TableRow>
                        )}
                        {!loading && !error && results.length === 0 && (
                            <TableRow>
                                <TableCell colSpan={5} className="text-center text-gray-500 py-10">
                                    <Package className="h-6 w-6 mx-auto mb-2" />
                                    {hasSearched ? "No matching records found." : "Enter a serial number to search billing data."}
                                </TableCell>
                            </TableRow>
                        )}
                        {!loading && !error && results.map((voucher) => (
                            <TableRow key={voucher._id} className="hover:bg-gray-700/50 border-gray-700">
                                <TableCell className="text-gray-300 font-medium whitespace-nowrap">{formatTallyDate(voucher.date)}</TableCell>
                                <TableCell className="text-gray-300">{voucher.voucher_number}</TableCell>
                                <TableCell className="text-gray-300">{voucher.party_name}</TableCell>
                                <TableCell>
                                    <div className="flex flex-col gap-1">
                                        {voucher.items.flatMap(item => item.serial_numbers).map(sn => (
                                            <Badge key={sn} variant="outline" className="text-gray-300 border-gray-600 font-mono">
                                                {sn}
                                            </Badge>
                                        ))}
                                    </div>
                                </TableCell>
                                <TableCell>
                                     <Badge variant="secondary" className="capitalize bg-gray-600 text-gray-200">
                                        {voucher.source_collection.replace(/_/g, ' ')}
                                    </Badge>
                                </TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            </CardContent>
        </Card>
    );
}