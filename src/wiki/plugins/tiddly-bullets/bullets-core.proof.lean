import «bullets-core.def»

set_option velvet.semantics.termination "total"

prove_correct swapAdjacent by
  velvet_vcgen [swapAdjacent] with finish

prove_correct nextUntitledPageTitle by
  velvet_vcgen [nextUntitledPageTitle] with finish [String.empty_append, String.append_empty]
